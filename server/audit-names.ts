// The one form of a person and of an address in the entries of the audit log
import type { Tx } from 'ferrobase:server'

// The server takes at most 100 values in one list of a filter
export const MOST_IN_LIST = 100

type Reader = Pick<Tx, 'find'>

interface Person {
    name?: string | null
    username?: string | null
    email?: string | null
}

/** The name, and for a person with none the sign-in name or the email: a label is never empty. */
export const personName = ({ name, username, email }: Person) => name || username || email || ''

/** These people by their ids. One that is gone is not in it. */
export async function personNames(db: Reader, ids: readonly string[]) {
    const all = [...new Set(ids)]
    const names = new Map<string, string>()
    for (let at = 0; at < all.length; at += MOST_IN_LIST) {
        const found = await db.find('users', {
            where: { id: { _in: all.slice(at, at + MOST_IN_LIST) } },
            fields: ['name', 'username', 'email'],
            limit: MOST_IN_LIST,
        })
        for (const person of found) names.set(person.id, personName(person))
    }
    return names
}

/**
 * What writes `local_part@domain`. With a domain that is gone, the local part stays alone. The delete of a domain is such
 * a case: its addresses go with it, and the hooks of `mailproto/addresses` get the changed addresses only, so nothing in
 * the commit has the name of the domain.
 */
export async function addressLabels(db: Reader, domainIds: readonly string[]) {
    const all = [...new Set(domainIds)]
    const domains = new Map<string, string>()
    for (let at = 0; at < all.length; at += MOST_IN_LIST) {
        const found = await db.find('mailproto/domains', {
            where: { id: { _in: all.slice(at, at + MOST_IN_LIST) } },
            fields: ['name'],
            limit: MOST_IN_LIST,
        })
        for (const { id, name } of found) domains.set(id, name)
    }
    return (localPart: string, domainId: string) =>
        [localPart, domains.get(domainId)].filter(Boolean).join('@')
}
