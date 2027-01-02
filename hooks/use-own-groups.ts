import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'

/** The groups of the signed-in person: a member row of a group gives its role to each person in it. */
export function useOwnGroups() {
    const memberships = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const { user } = useAuth()
    const query = useLiveQuery({
        queryKey: ['mail-own-groups', user.id],
        query: q => q.from({ g: memberships }).where(({ g }) => eq(g.user, user.id)),
    })
    return {
        groupIds: new Set((query.data ?? []).map(g => g.group_id)),
        query,
        source: memberships,
    }
}
