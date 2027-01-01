// One row of `mail/arrivals` for each delivered copy of a mail. The row is small: automation, AI and notifications start
// from it, and do not get the texts of the message. This module gets its objects of `ferrobase:server` as arguments.
// MAIL IS PRIVATE: no log line, job payload or error here has a text, a subject or an address.
import type { AdminDb, jobs, Tx } from 'ferrobase:server'
import { wasMarked } from './automatic'

export const ARRIVAL_JOB = 'mail-arrival'

/**
 * The work of `mailproto.delivered`: it only starts the job. A throw or a time-out of that entry deletes its work, and a
 * job runs again after a failure. When `enqueue` fails, this mail gets no arrival row: the mail itself stays, and the
 * server logs `mail_delivered_failed` with the id of the message.
 */
export async function startArrival(
    queue: Pick<typeof jobs, 'enqueue'>,
    { message }: { message: string }
) {
    await queue.enqueue(ARRIVAL_JOB, { message }, { key: `${ARRIVAL_JOB}:${message}` })
}

/** The address that took the copy. Empty for a copy with none, and for a catch-all, which is no address. */
async function addressOf(tx: Tx, id: string | null) {
    if (id === null) return ''
    const address = await tx.get('mailproto/addresses', id, { fields: ['local_part', 'domain'] })
    if (address === null || address.local_part === '*') return ''
    const domain = await tx.get('mailproto/domains', address.domain, { fields: ['name'] })
    return domain === null ? '' : `${address.local_part}@${domain.name}`
}

/**
 * Writes the row of the message, with the id of the message, so a second run writes nothing. A message that is gone gives
 * no row. A read that fails fails the job: a guess could say "not automatic" of an automatic mail.
 */
export async function writeArrival(
    db: Pick<AdminDb, 'transaction'>,
    id: string,
    afterCreate: (
        tx: Tx,
        arrival: { id: string; mailbox: string; received_at: number }
    ) => Promise<void> = async () => {}
): Promise<void> {
    await db.transaction(async tx => {
        if (await tx.get('mail/arrivals', id, { fields: ['message'] })) return
        // Never the texts or the parts: one message can have some MiB of them
        const message = await tx.get('mailproto/messages', id, {
            fields: [
                'mailbox',
                'thread',
                'from_address',
                'from_name',
                'subject',
                'has_attachments',
                'reasons',
                'received_at',
                'delivered_to',
                'direction',
                'verdict',
            ],
        })
        // A mail that came in has a thread. An entry of `mailproto.delivered` for a message of another direction is no
        // arrival
        if (message?.direction !== 'in' || message.thread == null) return
        await tx.create(
            'mail/arrivals',
            {
                id,
                message: id,
                mailbox: message.mailbox,
                thread: message.thread,
                from_address: message.from_address,
                from_name: message.from_name,
                subject: message.subject,
                has_attachments: message.has_attachments,
                is_automatic: wasMarked(message.reasons),
                verdict: message.verdict,
                received_at: message.received_at,
                delivered_to: message.delivered_to,
                delivered_address: await addressOf(tx, message.delivered_to),
            },
            { record: false }
        )
        await afterCreate(tx, { id, mailbox: message.mailbox, received_at: message.received_at })
    })
}

// The most rows of one delete: one transaction holds the only writer
const DELETE_PART = 100

type Rows = Pick<AdminDb, 'find' | 'batch'>

const remove = (db: Rows, rows: readonly { id: string }[]) =>
    db.batch(rows.map(({ id }) => ({ delete: 'mail/arrivals', id })))

/** Deletes the rows that came before `before`, in parts. True when `isOver` stopped it and rows can be left. */
export async function deleteOldArrivals(
    db: Rows,
    before: number,
    isOver: () => boolean
): Promise<boolean> {
    for (;;) {
        const found = await db.find('mail/arrivals', {
            where: { received_at: { _lt: before } },
            fields: [],
            limit: DELETE_PART,
        })
        if (found.length === 0) return false
        await remove(db, found)
        if (found.length < DELETE_PART) return false
        if (isOver()) return true
    }
}

/**
 * Deletes the rows whose message is gone, of one mailbox or of all. It reads the rows in the order of their ids, which are
 * the ids of their messages. Gives null at the end, and the id to go on after when `isOver` stopped it.
 */
export async function deleteOrphanArrivals(
    db: Rows,
    after: string,
    isOver: () => boolean,
    mailbox?: string
): Promise<string | null> {
    const ofMailbox = mailbox === undefined ? {} : { mailbox: { _eq: mailbox } }
    let last = after
    for (;;) {
        const part = await db.find('mail/arrivals', {
            where: { ...ofMailbox, id: { _gt: last } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: [],
            limit: DELETE_PART,
        })
        if (part.length === 0) return null
        const ids = part.map(({ id }) => id)
        const found = await db.find('mailproto/messages', {
            where: { id: { _in: ids } },
            fields: [],
            limit: DELETE_PART,
        })
        const there = new Set(found.map(({ id }) => id))
        const orphans = part.filter(({ id }) => !there.has(id))
        if (orphans.length > 0) await remove(db, orphans)
        if (part.length < DELETE_PART) return null
        last = ids[ids.length - 1]
        if (isOver()) return last
    }
}

/**
 * The same, for the rows of a mailbox that was deleted. Its delete took its messages. A new mailbox can have the id of it
 * before this runs, so a row whose message is there stays.
 */
export const deleteMailboxArrivals = (
    db: Rows,
    mailbox: string,
    after: string,
    isOver: () => boolean
) => deleteOrphanArrivals(db, after, isOver, mailbox)
