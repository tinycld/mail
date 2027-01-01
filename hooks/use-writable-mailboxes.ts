import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq, inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { MOST_IN_LIST } from '../lib/list-scope'
import { viewerRole } from '../shared/viewer-role'
import { useCanWriteMail } from './use-can-write-mail'
import { useMailCollections } from './use-mail-collections'

/**
 * The mailboxes of `ids` in which the person changes mail: not as a reader, not with the level `readonly`, and not while
 * the role is not known.
 */
export function useWritableMailboxes(ids: string[]): ReadonlySet<string> {
    const { members } = useMailCollections()
    const memberships = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const { user } = useAuth()
    const canWrite = useCanWriteMail()
    const asked = ids.length === 0 ? [''] : ids.slice(0, MOST_IN_LIST)
    const { data: rows } = useLiveQuery({
        queryKey: ['mail-member-rows', asked.join(' ')],
        query: q => q.from({ m: members }).where(({ m }) => inArray(m.mailbox, asked)),
    })
    const { data: own } = useLiveQuery({
        queryKey: ['mail-own-groups', user.id],
        query: q => q.from({ g: memberships }).where(({ g }) => eq(g.user, user.id)),
    })
    const groupIds = new Set((own ?? []).map(g => g.group_id))
    const writes = (id: string) => {
        const ofBox = (rows ?? []).filter(row => row.mailbox === id)
        const role = viewerRole(ofBox, user.id, groupIds)
        return role === 'owner' || role === 'member'
    }
    return new Set(canWrite ? asked.filter(writes) : [])
}
