import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { useLiveQuery } from '@tanstack/react-db'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import type { Destination } from '../lib/closed-text'
import { isIn } from '../lib/is-in'
import { shownMailboxName } from '../shared/mailbox-name'
import { useMailCollections } from './use-mail-collections'

export interface Target {
    mailbox: string | null
    group: string | null
}

const UNKNOWN: Destination = { kind: 'unknown', name: '' }

const present = (ids: (string | null)[]) => [...new Set(ids.filter(id => id !== null))].toSorted()

/**
 * The words for the mailbox or group of each target. An admin or owner of the organization does not read the personal
 * mailbox of another person, so a personal one is known by the profile of its person, also of a removed person.
 */
export function useDestinations(targets: Target[]) {
    const { mailboxes, profiles } = useMailCollections()
    const users = useUsers()
    const groups = useFerrobaseCollection({ collection: ferrobaseSchema.user_groups })
    const ids = present(targets.map(target => target.mailbox))
    const groupIds = present(targets.map(target => target.group))
    const boxes = useLiveQuery({
        queryKey: ['mail-destination-boxes', ids.join(' ')],
        query: q => q.from({ box: mailboxes }).where(({ box }) => isIn(box.id, ids)),
    })
    const owners = useLiveQuery({
        queryKey: ['mail-destination-profiles', ids.join(' ')],
        query: q => q.from({ p: profiles }).where(({ p }) => isIn(p.inbox, ids)),
    })
    const userIds = present((owners.data ?? []).map(profile => profile.user))
    const people = useLiveQuery({
        queryKey: ['mail-destination-users', userIds.join(' ')],
        query: q => q.from({ u: users }).where(({ u }) => isIn(u.id, userIds)),
    })
    const named = useLiveQuery({
        queryKey: ['mail-destination-groups', groupIds.join(' ')],
        query: q => q.from({ g: groups }).where(({ g }) => isIn(g.id, groupIds)),
    })

    const personOf = new Map((owners.data ?? []).map(profile => [profile.inbox, profile.user]))
    const userOf = new Map((people.data ?? []).map(user => [user.id, user]))
    const destinationOf = ({ mailbox, group }: Target): Destination => {
        if (group !== null) {
            const found = (named.data ?? []).find(row => row.id === group)
            return found ? { kind: 'group', name: found.name } : UNKNOWN
        }
        const box = (boxes.data ?? []).find(row => row.id === mailbox)
        if (box?.kind === 'shared') return { kind: 'shared', name: shownMailboxName(box.name) }
        const user = userOf.get(personOf.get(mailbox ?? '') ?? '')
        if (!user) return UNKNOWN
        return { kind: user.deleted ? 'removed' : 'person', name: user.name }
    }
    return {
        destinationOf,
        isReady: [boxes, owners, people, named].every(query => query.isReady),
    }
}
