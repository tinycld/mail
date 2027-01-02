import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { shownMailboxName } from '../shared/mailbox-name'
import { useDomains } from './use-domains'
import { useMailCollections } from './use-mail-collections'

/**
 * The shared mailboxes of the settings: those where the person is a member, and each one for an admin or owner of the
 * organization. It says nothing of who reads the mail: `useMailboxes` does.
 *
 * Three lists, and not the rows of each mailbox with it: such a read names the ids of all mailboxes in one filter, and
 * the server takes at most 100 values in a list.
 */
export function useSharedMailboxes() {
    const { mailboxes, members, addresses } = useMailCollections()
    const { names } = useDomains()
    const boxes = useLiveQuery({
        queryKey: ['mail-shared-mailboxes'],
        query: q => q.from({ box: mailboxes }).where(({ box }) => eq(box.kind, 'shared')),
    })
    const memberRows = useLiveQuery({
        queryKey: ['mail-all-member-rows'],
        query: q => q.from({ m: members }),
    })
    const addressRows = useLiveQuery({
        queryKey: ['mail-all-addresses'],
        query: q => q.from({ a: addresses }),
    })
    const membersOf = Map.groupBy(memberRows.data ?? [], row => row.mailbox)
    const addressesOf = Map.groupBy(addressRows.data ?? [], row => row.mailbox)
    const rows = (boxes.data ?? []).map(box => ({
        id: box.id,
        name: shownMailboxName(box.name),
        members: membersOf.get(box.id) ?? [],
        // A removed address stays as a closed row
        addresses: (addressesOf.get(box.id) ?? [])
            .filter(a => !a.closed)
            .map(a => ({
                id: a.id,
                source: a.source,
                email: `${a.local_part}@${names.get(a.domain) ?? ''}`,
            }))
            .toSorted((a, b) => a.email.localeCompare(b.email)),
    }))
    const lists = [boxes, memberRows, addressRows]
    return {
        mailboxes: rows.toSorted((a, b) => a.name.localeCompare(b.name)),
        isReady: lists.every(list => list.isReady),
        isError: lists.some(list => list.isLoadingError || list.isCrashed),
    }
}

export type SharedMailbox = ReturnType<typeof useSharedMailboxes>['mailboxes'][number]
