import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { useLiveQuery } from '@tanstack/react-db'
import { usePersons } from '@tinycld/core/client/lib/use-persons'

/** The persons and the groups that can be members of a mailbox. A guest reads no mail, so no guest is offered. */
export function usePrincipals() {
    const groups = useFerrobaseCollection({ collection: ferrobaseSchema.user_groups })
    const { persons } = usePersons()
    const { data } = useLiveQuery({
        queryKey: ['mail-groups'],
        query: q => q.from({ group: groups }),
    })
    const people = persons
        .filter(person => !person.isGuest)
        .map(person => ({
            value: `user:${person.id}`,
            label: person.email ? `${person.name} (${person.email})` : person.name,
        }))
    const teams = (data ?? []).map(group => ({
        value: `group:${group.id}`,
        label: `Group: ${group.name}`,
    }))
    const options = [...people, ...teams].toSorted((a, b) => a.label.localeCompare(b.label))
    return {
        options,
        emails: new Map(persons.map(person => [person.id, person.email])),
        groupNames: new Map((data ?? []).map(group => [group.id, group.name])),
    }
}

/** The columns of a member row for `user:<id>` or `group:<id>`. */
export function principalColumns(principal: string) {
    const [kind, id = ''] = principal.split(':')
    return kind === 'group' ? { user: null, group_id: id } : { user: id, group_id: null }
}
