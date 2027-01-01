// The mark of a shared mailbox in delete, which `server/delete-mailbox.ts` sets in the transaction that hides the mailbox
// and takes away with the mailbox row. The job deletes only with it.
import { kv } from 'ferrobase:server'

export const MARK = 'delete:'

export const isBeingDeleted = async (mailbox: string) => (await kv.get(MARK + mailbox)) !== null

/** Each mailbox in delete. One read for all of them: a hook of a commit has little time. */
export async function mailboxesInDelete(): Promise<ReadonlySet<string>> {
    const found = new Set<string>()
    let after: string | null = null
    do {
        const page: Awaited<ReturnType<typeof kv.list>> = await kv.list({
            prefix: MARK,
            ...(after !== null && { after }),
        })
        for (const { key } of page) found.add(key.slice(MARK.length))
        after = page.more ? page.cursor : null
    } while (after !== null)
    return found
}
