import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { viewerRole } from '../shared/viewer-role'
import { useCanWriteMail } from './use-can-write-mail'
import { useMailCollections } from './use-mail-collections'

/** False for a reader of the mailbox, for a person who only reads mail, and while the role is not known. */
export function useCanMarkRead(mailboxId: string | undefined) {
    const { members } = useMailCollections()
    const memberships = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const { user } = useAuth()
    const canWrite = useCanWriteMail()
    const { data: rows } = useLiveQuery({
        queryKey: ['mail-member-rows', mailboxId ?? ''],
        query: q => q.from({ m: members }).where(({ m }) => eq(m.mailbox, mailboxId ?? '')),
    })
    const { data: own } = useLiveQuery({
        queryKey: ['mail-own-groups', user.id],
        query: q => q.from({ g: memberships }).where(({ g }) => eq(g.user, user.id)),
    })
    const groupIds = new Set((own ?? []).map(g => g.group_id))
    const role = viewerRole(rows ?? [], user.id, groupIds)
    return canWrite && (role === 'owner' || role === 'member')
}
