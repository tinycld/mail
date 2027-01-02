import { eq, inArray, or } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { MOST_IN_LIST } from '../lib/list-scope'
import { viewerRole } from '../shared/viewer-role'
import { useMailCollections } from './use-mail-collections'
import { useOwnGroups } from './use-own-groups'

/**
 * The mailboxes in which the signed-in person is a member, direct or through a group. An admin or owner of the
 * organization also reads the rows of each shared mailbox and its members, so a row that loads is no membership.
 */
export function useOwnMemberships() {
    const { members } = useMailCollections()
    const { user } = useAuth()
    const groups = useOwnGroups()
    const asked = groups.groupIds.size === 0 ? [''] : [...groups.groupIds].slice(0, MOST_IN_LIST)
    const query = useLiveQuery({
        queryKey: ['mail-own-member-rows', user.id, asked.join(' ')],
        query: q =>
            q
                .from({ m: members })
                .where(({ m }) => or(eq(m.user, user.id), inArray(m.group_id, asked))),
    })
    const rows = query.data ?? []
    const mine = rows.filter(row => viewerRole([row], user.id, groups.groupIds) !== null)
    return {
        mailboxIds: new Set(mine.map(row => row.mailbox)),
        isReady: groups.query.isReady && query.isReady,
        isError:
            groups.query.isLoadingError ||
            groups.query.isCrashed ||
            query.isLoadingError ||
            query.isCrashed,
        collection: query.collection,
        sources: [members, groups.source] as const,
    }
}
