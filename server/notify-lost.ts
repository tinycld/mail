// Takes the notifications of a mailbox from the people who can no longer read it. `canRead` stops only the new ones.
// `server/notify.ts` gives the rows and the jobs.

/** The most rows of one part. */
const MOST_LOST = 200

export interface LostJob {
    mailbox: string
    /** The last row of the part before this one. */
    after?: string
}

type RecordRef = { collection: string; id: string }

interface LostTx {
    withdraw(record: RecordRef, users: string[]): Promise<void>
    setUsers(id: string, users: string[]): Promise<void>
    remove(id: string): Promise<void>
    enqueue(job: LostJob, key: string): Promise<unknown>
}

export interface LostStore {
    /** The rows of the notifications of the mailbox that were sent, after this id, in the order of the ids. */
    rows(after: string, most: number): Promise<{ id: string; users: string[] }[]>
    /** The people who read the mailbox now. */
    readers(): Promise<ReadonlySet<string>>
    transaction(run: (tx: LostTx) => Promise<void>): Promise<void>
}

export const LOST_JOB = 'mail-notify-lost'

/** A second one while this one waits does nothing: the removal of a group makes one job for each mailbox. */
export const lostJob = (mailbox: string) => ({ job: { mailbox }, key: `${LOST_JOB}:${mailbox}` })

type Member = { mailbox: string; user?: string | null; group_id?: string | null }

/** A change of the role takes nothing from a person, and each check reads all rows of the mailbox. */
export const mayLose = (old: Member, now: Member) =>
    old.mailbox !== now.mailbox || old.user !== now.user || old.group_id !== now.group_id

/**
 * Who may have a notification about a mailbox: a member of it who also passes its read rule. The rule alone is not
 * enough: it lets an admin who is no member read the row of a shared mailbox, and no mail.
 */
export async function readsNotice(
    readerId: string,
    members: () => Promise<readonly string[]>,
    mayRead: () => Promise<boolean>
) {
    return (await members()).includes(readerId) && mayRead()
}

/** The row of a notification of many mails has the id of the mailbox, and each other one the id of its message. */
const recordOf = (row: string, mailbox: string) => ({
    collection: row === mailbox ? 'mailproto/mailboxes' : 'mailproto/messages',
    id: row,
})

export async function withdrawLost(store: LostStore, { mailbox, after = '' }: LostJob) {
    const rows = await store.rows(after, MOST_LOST)
    if (rows.length === 0) return
    const readers = await store.readers()
    await store.transaction(async tx => {
        for (const { id, users } of rows) {
            const lost = users.filter(user => !readers.has(user))
            if (lost.length === 0) continue
            await tx.withdraw(recordOf(id, mailbox), lost)
            const kept = users.filter(user => readers.has(user))
            if (kept.length === 0) await tx.remove(id)
            else await tx.setUsers(id, kept)
        }
        if (rows.length === MOST_LOST) {
            const next = rows[rows.length - 1].id
            // With the place: the part of one person must not take the place of the part of another one
            await tx.enqueue({ mailbox, after: next }, `${LOST_JOB}.next:${mailbox}:${next}`)
        }
    })
}

/** The most rows of one part of the daily pass. */
const MOST_CHECKED = 100

export interface OrphanStore {
    /** The rows of the notifications that were sent, after this id, in the order of the ids. */
    rows(after: string, most: number): Promise<{ id: string; mailbox: string; users: string[] }[]>
    /** The ids of these records that are there. */
    found(collection: string, ids: string[]): Promise<ReadonlySet<string>>
    /** The people who are members of this mailbox now. */
    readers(mailbox: string): Promise<ReadonlySet<string>>
    transaction(
        run: (tx: {
            /** With no users, it takes the notification from each person. */
            withdraw(record: RecordRef, users?: string[]): Promise<void>
            setUsers(id: string, users: string[]): Promise<void>
            remove(id: string): Promise<void>
            enqueue(after: string, key: string): Promise<unknown>
        }) => Promise<void>
    ): Promise<void>
}

/**
 * The daily pass. It takes the notification and the row of a record that is gone: not in a hook of each delete, which
 * made the delete of a mailbox 3 times as long. It also takes the notifications from a person who lost the mailbox and
 * whose job failed for good.
 */
export async function removeOrphans(store: OrphanStore, after: string) {
    const rows = await store.rows(after, MOST_CHECKED)
    if (rows.length === 0) return
    const records = rows.map(({ id, mailbox }) => recordOf(id, mailbox))
    const there = new Set<string>()
    for (const collection of new Set(records.map(record => record.collection))) {
        const ids = records.flatMap(each => (each.collection === collection ? [each.id] : []))
        for (const id of await store.found(collection, ids)) there.add(id)
    }
    const readers = new Map<string, ReadonlySet<string>>()
    for (const mailbox of new Set(rows.map(row => row.mailbox))) {
        readers.set(mailbox, await store.readers(mailbox))
    }
    await store.transaction(async tx => {
        for (const { id, mailbox, users } of rows) {
            const record = recordOf(id, mailbox)
            if (!there.has(id)) {
                await tx.withdraw(record)
                await tx.remove(id)
                continue
            }
            const kept = users.filter(user => readers.get(mailbox)?.has(user))
            if (kept.length === users.length) continue
            await tx.withdraw(
                record,
                users.filter(user => !kept.includes(user))
            )
            if (kept.length === 0) await tx.remove(id)
            else await tx.setUsers(id, kept)
        }
        if (rows.length === MOST_CHECKED) {
            const next = rows[rows.length - 1].id
            // With the place: a part of one day must not take the place of a part of the next day
            await tx.enqueue(next, `mail-notify-orphans.next:${next}`)
        }
    })
}
