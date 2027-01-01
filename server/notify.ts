// The notification of new mail: one for each person and window of 2 minutes of a mailbox. `server/arrival.ts` opens the
// window in the job that writes the arrival, so nothing here runs in the transaction of a delivery.
//
// `mail/notices` has one row for each message: pending until its window ends, and then kept only when a notification is
// about it (`record_id`), with the users who got it. With it, a person who loses the mailbox loses the notification.
// MAIL IS PRIVATE: no log line, job payload or error here has a text, a subject or an address.
import { can, type Db, hooks, jobs, log, newId, push, type Tx } from 'ferrobase:server'
import { isKnownAddress } from '@tinycld/core/server/addressbook'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { z } from 'zod'
import { isNewMail, messagesFor, type NewMessage, noticeOf } from './notify-select'

const TYPE = 'mail_new_message'
const WINDOW_JOB = 'mail-notify-window'
const LOST_JOB = 'mail-notify-lost'
const IMPORTANT_JOB = 'mail-notify-known-senders'
const WINDOW_MS = 2 * 60 * 1000
// The most values of one list of a filter
const PAGE = 100
/** The most messages of one notification. More wait for the next run, which starts at once. */
const MOST_IN_WINDOW = 500
const MOST_LOST = 200
/** The people of one job for known senders only. */
const IMPORTANT_PART = 10

provideNotificationKinds('mail', [
    {
        type: TYPE,
        package: 'mail',
        access: 'record',
        isMutable: true,
        canRead: async (reader, { id }, db) => {
            const message = await db.get('mailproto/messages', id)
            return message !== null && can(reader, 'read', 'mailproto/messages', message)
        },
    },
])

const { notifyUsers, withdrawNotifications } = bindNotifications({ jobs, log, newId, push }, 'mail')

const windowKey = (mailbox: string) => `${WINDOW_JOB}:${mailbox}`

/** In the transaction that writes the arrival. A window that waits takes the message too. */
export async function openWindow(
    tx: Tx,
    arrival: { id: string; mailbox: string; received_at: number }
) {
    if (!isNewMail(arrival.received_at, Date.now())) return
    const { id, mailbox } = arrival
    await tx.create('mail/notices', { id, mailbox, sent: false, users: [] }, { record: false })
    await jobs.enqueue(WINDOW_JOB, { mailbox }, { key: windowKey(mailbox), delay: WINDOW_MS })
}

function partsOf<T>(items: readonly T[], size = PAGE) {
    const parts: T[][] = []
    for (let at = 0; at < items.length; at += size) parts.push(items.slice(at, at + size))
    return parts
}

/** Each row of a query by the values of one list, in parts. */
async function inParts<V, R>(values: readonly V[], read: (part: V[]) => Promise<readonly R[]>) {
    const found: R[] = []
    for (const part of partsOf([...new Set(values)])) found.push(...(await read(part)))
    return found
}

/** Each row of a query that gives the rows after an id, in the order of the ids. */
async function allRows<R extends { id: string }>(read: (after: string) => Promise<readonly R[]>) {
    const found: R[] = []
    for (let after = ''; ; after = found[found.length - 1].id) {
        const page = await read(after)
        found.push(...page)
        if (page.length < PAGE) return found
    }
}

const byId = [{ field: 'id', direction: 'asc' }] as const

/** The people who get the mail of a mailbox now: members, direct or by a group, who are no guest and not disabled. */
async function peopleOf(db: Db, mailbox: string) {
    const members = await allRows(after =>
        db.find('mailproto/members', {
            where: { mailbox: { _eq: mailbox }, id: { _gt: after } },
            orderBy: byId,
            fields: ['user', 'group_id'],
            limit: PAGE,
        })
    )
    const groups = members.flatMap(({ group_id }) => (group_id ? [group_id] : []))
    const ids = members.flatMap(({ user }) => (user ? [user] : []))
    for (const group of groups) {
        const rows = await allRows(after =>
            db.find('group_members', {
                where: { group_id: { _eq: group }, id: { _gt: after } },
                orderBy: byId,
                fields: ['user'],
                limit: PAGE,
            })
        )
        ids.push(...rows.map(({ user }) => user))
    }
    return inParts(ids, part =>
        db.find('users', {
            where: {
                id: { _in: part },
                role: { _in: ['owner', 'admin', 'member'] },
                disabled: { _eq: false },
            },
            fields: ['email'],
            limit: PAGE,
        })
    )
}

/** The messages of the pending rows that are still new at the end of the window. */
async function stillNew(db: Db, mailbox: string, ids: readonly string[]): Promise<NewMessage[]> {
    const inbox = await db.find('mailproto/folders', {
        where: { mailbox: { _eq: mailbox }, special: { _eq: 'inbox' } },
        fields: [],
        limit: 1,
    })
    const states = await inParts(ids, part =>
        db.find('mailproto/states', {
            where: { message: { _in: part } },
            fields: ['message', 'folder', 'seen', 'deleted'],
            limit: PAGE,
        })
    )
    const unread = states.filter(
        state => state.folder === inbox[0]?.id && !state.seen && !state.deleted
    )
    // A message that is gone has no state
    const arrivals = await inParts(
        unread.map(({ message }) => message),
        part =>
            db.find('mail/arrivals', {
                where: { id: { _in: part } },
                fields: [
                    'thread',
                    'from_address',
                    'from_name',
                    'subject',
                    'received_at',
                    'verdict',
                ],
                limit: PAGE,
            })
    )
    return arrivals
        .filter(({ verdict }) => verdict !== 'junk' && verdict !== 'virus')
        .map(row => ({
            id: row.id,
            thread: row.thread,
            from: (row.from_address ?? '').toLowerCase(),
            sender: row.from_name || row.from_address || 'an unknown sender',
            subject: row.subject ?? '',
            receivedAt: row.received_at,
        }))
}

/** The addresses of each of these people: their login address, and each address that they send from. */
interface Recipient {
    id: string
    email?: string | null
}

async function addressesOf(db: Db, people: readonly Recipient[]) {
    const own = new Map(people.map(p => [p.id, new Set([(p.email ?? '').toLowerCase()])]))
    const identities = await inParts(
        people.map(({ id }) => id),
        part =>
            allRows(after =>
                db.find('mailproto/identities', {
                    where: { user: { _in: part }, id: { _gt: after } },
                    orderBy: byId,
                    fields: ['user', 'address'],
                    limit: PAGE,
                })
            )
    )
    const addresses = await inParts(
        identities.map(({ address }) => address),
        part =>
            db.find('mailproto/addresses', {
                where: { id: { _in: part } },
                fields: ['local_part', 'domain'],
                limit: PAGE,
            })
    )
    const domains = await inParts(
        addresses.map(({ domain }) => domain),
        part =>
            db.find('mailproto/domains', {
                where: { id: { _in: part } },
                fields: ['name'],
                limit: PAGE,
            })
    )
    const domainNames = new Map(domains.map(({ id, name }) => [id, name]))
    const addressOf = new Map(
        addresses.map(a => [a.id, `${a.local_part}@${domainNames.get(a.domain)}`.toLowerCase()])
    )
    for (const { user, address } of identities) {
        own.get(user)?.add(addressOf.get(address) ?? '')
    }
    return own
}

/** Those who want a notification of known senders only. */
async function importantOnly(db: Db, users: readonly string[]) {
    const rows = await inParts(users, part =>
        db.find('mail/settings', {
            where: { user: { _in: part }, important_only: { _eq: true } },
            fields: ['user'],
            limit: PAGE,
        })
    )
    return new Set(rows.map(({ user }) => user))
}

/** One notification with the people who get the same messages. */
async function noticesOf(
    db: Db,
    messages: readonly NewMessage[],
    people: readonly Recipient[],
    isImportantOnly: boolean
) {
    const own = await addressesOf(db, people)
    const notices = new Map<string, Notice>()
    for (const { id } of people) {
        const person = { ownAddresses: own.get(id) ?? new Set<string>(), isImportantOnly }
        const theirs = await messagesFor(messages, person, from => isKnownAddress(id, from))
        if (theirs.length === 0) continue
        const same = theirs.map(message => message.id).join()
        const notice = notices.get(same) ?? { messages: theirs, users: [] }
        notice.users.push(id)
        notices.set(same, notice)
    }
    return [...notices.values()]
}

interface Notice {
    messages: NewMessage[]
    users: string[]
}

/** Enqueues the notifications, and gives the users of each message that one is about. */
async function tell(mailbox: string, notices: readonly Notice[]) {
    const told = new Map<string, string[]>()
    for (const { messages, users } of notices) {
        const notice = noticeOf(messages, mailbox)
        await notifyUsers(users, { type: TYPE, ...notice }, { key: `mail:${notice.record.id}` })
        told.set(messages[0].id, [...(told.get(messages[0].id) ?? []), ...users])
    }
    return told
}

const windowSchema = z.object({ mailbox: z.string().min(1) })

jobs.define<{ mailbox: string }>(
    WINDOW_JOB,
    async ({ payload, db }) => {
        const { mailbox } = windowSchema.parse(payload)
        const pending = await db.find('mail/notices', {
            where: { mailbox: { _eq: mailbox }, sent: { _eq: false } },
            orderBy: byId,
            fields: [],
            limit: MOST_IN_WINDOW,
        })
        if (pending.length === 0) return
        const ids = pending.map(({ id }) => id)
        const people = await peopleOf(db, mailbox)
        const important = await importantOnly(
            db,
            people.map(({ id }) => id)
        )
        const everySender = people.filter(({ id }) => !important.has(id))
        const notices = await noticesOf(db, await stillNew(db, mailbox, ids), everySender, false)
        // One transaction: a run again finds no pending row, or sends all
        await db.transaction(async tx => {
            const told = await tell(mailbox, notices)
            await tx.batch(
                ids.map(id => {
                    const users = told.get(id)
                    return users
                        ? { update: 'mail/notices' as const, id, set: { sent: true, users } }
                        : { delete: 'mail/notices' as const, id }
                })
            )
            // An address book is asked for each sender and person: for many people, that is more than one run can do
            for (const [at, users] of partsOf([...important], IMPORTANT_PART).entries()) {
                await jobs.enqueue(
                    IMPORTANT_JOB,
                    { mailbox, messages: ids, users },
                    { key: `${IMPORTANT_JOB}:${ids[0]}:${at}` }
                )
            }
            if (ids.length === MOST_IN_WINDOW) {
                await jobs.enqueue(WINDOW_JOB, { mailbox }, { key: `${windowKey(mailbox)}.next` })
            }
        })
    },
    { attempts: 10, concurrency: 2 }
)

const importantSchema = z.object({
    mailbox: z.string().min(1),
    messages: z.array(z.string()).max(MOST_IN_WINDOW),
    users: z.array(z.string()).max(IMPORTANT_PART),
})

/** The same for some of the people who want known senders only. */
jobs.define<z.infer<typeof importantSchema>>(
    IMPORTANT_JOB,
    async ({ payload, db }) => {
        const { mailbox, messages, users } = importantSchema.parse(payload)
        const asked = new Set(users)
        const people = (await peopleOf(db, mailbox)).filter(({ id }) => asked.has(id))
        const live = await stillNew(db, mailbox, messages)
        const notices = await noticesOf(db, live, people, true)
        await db.transaction(async tx => {
            for (const [id, added] of await tell(mailbox, notices)) {
                const row = await tx.get('mail/notices', id, { fields: ['users'] })
                if (row === null) {
                    const values = { id, mailbox, sent: true, users: added }
                    await tx.create('mail/notices', values, { record: false })
                } else {
                    const before = z.array(z.string()).parse(row.users)
                    const set = { users: [...new Set([...before, ...added])] }
                    await tx.update('mail/notices', id, set, { record: false })
                }
            }
        })
    },
    { attempts: 10, concurrency: 2 }
)

const lostSchema = z.object({ mailbox: z.string().min(1), after: z.string().optional() })

// The notifications of a mailbox that a person can no longer read. `canRead` stops only the new ones
jobs.define<{ mailbox: string; after?: string }>(LOST_JOB, async ({ payload, db }) => {
    const { mailbox, after = '' } = lostSchema.parse(payload)
    const rows = await db.find('mail/notices', {
        where: { mailbox: { _eq: mailbox }, sent: { _eq: true }, id: { _gt: after } },
        orderBy: byId,
        fields: ['users'],
        limit: MOST_LOST,
    })
    if (rows.length === 0) return
    const readers = new Set((await peopleOf(db, mailbox)).map(({ id }) => id))
    await db.transaction(async tx => {
        for (const row of rows) {
            const users = z.array(z.string()).parse(row.users)
            const lost = users.filter(user => !readers.has(user))
            if (lost.length === 0) continue
            await withdrawNotifications({ collection: 'mailproto/messages', id: row.id }, lost)
            const kept = users.filter(user => readers.has(user))
            await tx.update('mail/notices', row.id, { users: kept }, { record: false })
        }
        if (rows.length === MOST_LOST) {
            const next = { mailbox, after: rows[rows.length - 1].id }
            await jobs.enqueue(LOST_JOB, next, { key: `${LOST_JOB}.next:${mailbox}` })
        }
    })
})

// A second enqueue while one waits does nothing: the removal of a group makes one job for each mailbox
const checkAccess = (mailbox: string) =>
    jobs.enqueue(LOST_JOB, { mailbox }, { key: `${LOST_JOB}:${mailbox}` })

hooks.after('mailproto/members', 'delete', async ({ record }) => {
    await checkAccess(record.mailbox)
})

hooks.after('mailproto/members', 'update', async ({ old }) => {
    await checkAccess(old.mailbox)
})

hooks.after('group_members', 'delete', async ({ record, db }) => {
    const members = await allRows(after =>
        db.find('mailproto/members', {
            where: { group_id: { _eq: record.group_id }, id: { _gt: after } },
            orderBy: byId,
            fields: ['mailbox'],
            limit: PAGE,
        })
    )
    for (const { mailbox } of members) await checkAccess(mailbox)
})

// Also each message of a deleted mailbox
hooks.after('mailproto/messages', 'delete', async ({ record, db }) => {
    const row = await db.get('mail/notices', record.id, { fields: ['sent'] })
    if (row === null) return
    await db.transaction(async tx => {
        if (row.sent) {
            await withdrawNotifications({ collection: 'mailproto/messages', id: record.id })
        }
        await tx.delete('mail/notices', record.id)
    })
})
