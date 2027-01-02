import { eq, or } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { isIn } from '../lib/is-in'
import { viewerRole } from '../shared/viewer-role'
import { useLastComplete } from './use-last-complete'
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
    const asked = [...groups.groupIds].toSorted()
    const query = useLiveQuery({
        queryKey: ['mail-own-member-rows', user.id, asked.join(' ')],
        query: q =>
            q
                .from({ m: members })
                .where(({ m }) => or(eq(m.user, user.id), isIn(m.group_id, asked))),
    })
    const rows = query.data ?? []
    const mine = rows.filter(row => viewerRole([row], user.id, groups.groupIds) !== null)
    const mailboxIds = new Set(mine.map(row => row.mailbox))
    // A new group starts the query again: the sidebar and the open page keep the mailboxes that they had
    const complete = useLastComplete(groups.query.isReady && query.isReady, mailboxIds)
    return {
        mailboxIds: complete ?? mailboxIds,
        isReady: complete !== undefined,
        isError:
            groups.query.isLoadingError ||
            groups.query.isCrashed ||
            query.isLoadingError ||
            query.isCrashed,
        collection: query.collection,
        sources: [members, groups.source] as const,
    }
}
