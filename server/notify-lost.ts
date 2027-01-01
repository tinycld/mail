// Takes the notifications of a mailbox from the people who can no longer read it. `canRead` stops only the new ones.
// `server/notify.ts` gives the rows and the jobs.

/** The most rows of one part. */
const MOST_LOST = 200

export interface LostJob {
    mailbox: string
    /** The last row of the part before this one. */
    after?: string
}

interface LostTx {
    withdraw(record: { collection: string; id: string }, users: string[]): Promise<void>
    setUsers(id: string, users: string[]): Promise<void>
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
            await tx.setUsers(
                id,
                users.filter(user => readers.has(user))
            )
        }
        if (rows.length === MOST_LOST) {
            const next = rows[rows.length - 1].id
            // With the place: the part of one person must not take the place of the part of another one
            await tx.enqueue({ mailbox, after: next }, `${LOST_JOB}.next:${mailbox}:${next}`)
        }
    })
}
