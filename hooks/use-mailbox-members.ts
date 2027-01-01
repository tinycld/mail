import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { onlyOwnerRow, viewerRole } from '../shared/viewer-role'
import { useCanWriteMail } from './use-can-write-mail'
import { useMailCollections } from './use-mail-collections'
import { usePrincipals } from './use-principals'

/** The member rows of one mailbox, and what the signed-in person may do with them. */
export function useMailboxMembers(mailboxId: string) {
    const { members } = useMailCollections()
    const users = useUsers()
    const memberships = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const { user } = useAuth()
    const { isAdmin } = useCurrentRole()
    const canWrite = useCanWriteMail()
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
    const groupIds = new Set((own ?? []).map(g => g.group_id))
    const role = viewerRole(rows, user.id, groupIds)
    // The rule lets a manager change each row
    const locked = isAdmin ? null : onlyOwnerRow(rows, user.id, groupIds)
    const owners = rows.filter(row => row.role === 'owner')
    const ownRow = rows.find(row => row.isSelf)
    const sorted = rows
        .map(row => ({
            ...row,
            /** The person cannot change this row. */
            isLocked: row.id === locked?.id,
            isLastOwner: owners.length === 1 && owners[0]?.id === row.id,
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name))
    return {
        rows: sorted,
        isAdmin,
        canRename: canWrite && isAdmin,
        canManage: canWrite && (isAdmin || role === 'owner'),
        ownRow: sorted.find(row => row.id === ownRow?.id),
        /** The names of the groups that give the access, for a person with no row of their own. */
        accessGroups: ownRow
            ? []
            : rows.filter(row => row.group_id && groupIds.has(row.group_id)).map(row => row.name),
    }
}

export type MailboxMember = ReturnType<typeof useMailboxMembers>['rows'][number]
