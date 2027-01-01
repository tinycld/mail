import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { viewerRole } from '../shared/viewer-role'
import { useMailCollections } from './use-mail-collections'
import { usePrincipals } from './use-principals'

/** The member rows of one mailbox, and what the signed-in person may do with them. */
export function useMailboxMembers(mailboxId: string) {
    const { members } = useMailCollections()
    const users = useUsers()
    const memberships = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const { user } = useAuth()
    const { isAdmin } = useCurrentRole()
    const { emails, groupNames } = usePrincipals()
    const { data } = useLiveQuery({
        queryKey: ['mail-mailbox-members', mailboxId],
        query: q =>
            q
                .from({ m: members })
                .where(({ m }) => eq(m.mailbox, mailboxId))
                .select(({ m }) => ({
                    id: m.id,
                    user: m.user,
                    group_id: m.group_id,
                    role: m.role,
                    person: materialize(
                        q
                            .from({ u: users })
                            .where(({ u }) => eq(u.id, m.user))
                            .findOne()
                    ),
                })),
    })
    const { data: own } = useLiveQuery({
        queryKey: ['mail-own-groups', user.id],
        query: q => q.from({ g: memberships }).where(({ g }) => eq(g.user, user.id)),
    })
    const rows = (data ?? []).map(row => {
        const email = row.user ? (emails.get(row.user) ?? null) : null
        const name = row.group_id
            ? (groupNames.get(row.group_id) ?? 'Group')
            : row.person?.name || email || 'Unknown person'
        return {
            ...row,
            name,
            email,
            /** What tells two members apart. */
            key: email ?? name,
            isGroup: row.group_id !== null,
            isSelf: row.user === user.id,
        }
    })
    const role = viewerRole(rows, user.id, new Set((own ?? []).map(g => g.group_id)))
    return {
        rows: rows.toSorted((a, b) => a.name.localeCompare(b.name)),
        isManager: isAdmin,
        canManage: isAdmin || role === 'owner',
        ownRow: rows.find(row => row.isSelf),
    }
}

export type MailboxMember = ReturnType<typeof useMailboxMembers>['rows'][number]
