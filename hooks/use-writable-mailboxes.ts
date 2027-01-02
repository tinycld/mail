import { useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { isIn } from '../lib/is-in'
import { viewerRole } from '../shared/viewer-role'
import { useCanWriteMail } from './use-can-write-mail'
import { useLastComplete } from './use-last-complete'
import { useMailCollections } from './use-mail-collections'
import { useOwnGroups } from './use-own-groups'

/**
 * The mailboxes of `ids` in which the person changes mail: not as a reader, not with the level `readonly`, and not while
 * the role is not known.
 */
export function useWritableMailboxes(ids: string[]): ReadonlySet<string> {
    const { members } = useMailCollections()
    const { groupIds } = useOwnGroups()
    const { user } = useAuth()
    const canWrite = useCanWriteMail()
    const asked = ids.toSorted()
    const query = useLiveQuery({
        queryKey: ['mail-member-rows', asked.join(' ')],
        query: q => q.from({ m: members }).where(({ m }) => isIn(m.mailbox, asked)),
    })
    // A new mailbox starts the query again. The rights of the others must not go away for that. Before the first
    // answer there is only what the store holds
    const rows = useLastComplete(query.isReady, query.data) ?? query.data
    const writes = (id: string) => {
        const ofBox = (rows ?? []).filter(row => row.mailbox === id)
        const role = viewerRole(ofBox, user.id, groupIds)
        return role === 'owner' || role === 'member'
    }
    return new Set(canWrite ? asked.filter(writes) : [])
}
