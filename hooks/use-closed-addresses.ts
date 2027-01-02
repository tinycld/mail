import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useMailCollections } from './use-mail-collections'

/**
 * The removed addresses. A removed address stays as a closed row, and its name stays taken: to add it again is to open
 * that row, which the server permits to an admin, and to an owner of both mailboxes.
 */
export function useClosedAddresses() {
    const { addresses } = useMailCollections()
    const { data } = useLiveQuery({
        queryKey: ['mail-closed-addresses'],
        query: q => q.from({ a: addresses }).where(({ a }) => eq(a.closed, true)),
    })
    return {
        find: (localPart: string, domain: string) =>
            (data ?? []).find(row => row.local_part === localPart && row.domain === domain),
        /** In a write of the caller. */
        open: (id: string, mailbox: string) => {
            addresses.update(id, draft => {
                draft.closed = false
                draft.mailbox = mailbox
                draft.group_id = null
            })
        },
    }
}
