import { eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import { shownMailboxName } from '../shared/mailbox-name'
import { useDomains } from './use-domains'
import { useMailCollections } from './use-mail-collections'

/**
 * The shared mailboxes of the settings: those where the person is a member, and each one for an admin or owner of the
 * organization. It says nothing of who reads the mail: `useMailboxes` does.
 */
export function useSharedMailboxes() {
    const { mailboxes, members, addresses } = useMailCollections()
    const { names } = useDomains()
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['mail-shared-mailboxes'],
        query: q =>
            q
                .from({ box: mailboxes })
                .where(({ box }) => eq(box.kind, 'shared'))
                .select(({ box }) => ({
                    id: box.id,
                    name: box.name,
                    members: materialize(
                        q.from({ m: members }).where(({ m }) => eq(m.mailbox, box.id))
                    ),
                    addresses: materialize(
                        q.from({ a: addresses }).where(({ a }) => eq(a.mailbox, box.id))
                    ),
                })),
    })
    const rows = (data ?? []).map(box => ({
        ...box,
        name: shownMailboxName(box.name),
        // A removed address stays as a closed row
        addresses: box.addresses
            .filter(a => !a.closed)
            .map(a => ({
                id: a.id,
                source: a.source,
                email: `${a.local_part}@${names.get(a.domain) ?? ''}`,
            }))
            .toSorted((a, b) => a.email.localeCompare(b.email)),
    }))
    return {
        mailboxes: rows.toSorted((a, b) => a.name.localeCompare(b.name)),
        isReady,
        isError: isLoadingError || isCrashed,
    }
}

export type SharedMailbox = ReturnType<typeof useSharedMailboxes>['mailboxes'][number]
