import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { usePersons } from '@tinycld/core/client/lib/use-persons'
import { isIn } from '../lib/is-in'
import { useDomains } from './use-domains'
import { useMailCollections } from './use-mail-collections'

const startOfEmail = (email: string) => email.split('@')[0]?.toLowerCase() ?? ''

/**
 * The people who are here and did not get the address of their sign-in name, because that address is closed. The server
 * gives such a person another name with a number, and says nothing.
 */
export function useClosedNames() {
    const { addresses, profiles } = useMailCollections()
    const { names: domains } = useDomains()
    const { persons } = usePersons()
    const people = persons.flatMap(person =>
        person.isGuest || !person.email
            ? []
            : [{ id: person.id, email: person.email, start: startOfEmail(person.email) }]
    )
    const starts = [...new Set(people.map(person => person.start))].toSorted()
    const closed = useLiveQuery({
        queryKey: ['mail-closed-names', starts.join(' ')],
        query: q =>
            q
                .from({ a: addresses })
                .where(({ a }) => eq(a.closed, true))
                .where(({ a }) => isIn(a.local_part, starts)),
    })
    const taken = new Set((closed.data ?? []).map(address => address.local_part))
    const ids = people
        .filter(person => taken.has(person.start))
        .map(person => person.id)
        .toSorted()
    const own = useLiveQuery({
        queryKey: ['mail-closed-name-profiles', ids.join(' ')],
        query: q => q.from({ p: profiles }).where(({ p }) => isIn(p.user, ids)),
    })
    const inboxOf = new Map((own.data ?? []).map(profile => [profile.user, profile.inbox]))

    return (closed.data ?? []).flatMap(address =>
        people.flatMap(person => {
            const inbox = inboxOf.get(person.id)
            // An address that is closed in their own mailbox is one that they had, and that a person removed
            if (person.start !== address.local_part || !inbox || inbox === address.mailbox) {
                return []
            }
            const domain = domains.get(address.domain) ?? ''
            return [
                {
                    id: address.id,
                    localPart: address.local_part,
                    domain,
                    email: `${address.local_part}@${domain}`,
                    person: person.email,
                    inbox,
                },
            ]
        })
    )
}

export type ClosedName = ReturnType<typeof useClosedNames>[number]
