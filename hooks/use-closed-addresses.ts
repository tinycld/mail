import { and, createLiveQueryCollection, eq, inArray } from '@tanstack/db'
import { ready } from '../lib/change-states'
import { MOST_IN_LIST } from '../lib/list-scope'
import { useMailCollections } from './use-mail-collections'

/** An error that the form of the address shows at its field. */
const notAnswered = () => {
    const text = 'The server did not answer. Try again.'
    return Object.assign(new Error(text), { errors: { local_part: text } })
}

/**
 * The removed addresses. A removed address stays as a closed row, and its name stays taken: to add it again is to open
 * that row, which the server permits to an admin, and to an owner of both mailboxes.
 */
export function useClosedAddresses() {
    const { addresses } = useMailCollections()
    return {
        /** The closed rows of one name on these domains. They stay in the app, to open them, until `release`. */
        read: async (localPart: string, domains: string[]) => {
            const asked = domains.length === 0 ? [''] : domains.slice(0, MOST_IN_LIST)
            const found = createLiveQueryCollection({
                query: q =>
                    q
                        .from({ a: addresses })
                        .where(({ a }) =>
                            and(
                                eq(a.closed, true),
                                eq(a.local_part, localPart),
                                inArray(a.domain, asked)
                            )
                        ),
            })
            try {
                const rows = await ready(found.toArrayWhenReady(), notAnswered())
                return { rows: [...rows], release: () => found.cleanup() }
            } catch (error) {
                await found.cleanup()
                throw error
            }
        },
        /** In a write of the caller. */
        open: (id: string, mailbox: string) => {
            addresses.update(id, draft => {
                draft.closed = false
                draft.mailbox = mailbox
                draft.group_id = null
            })
        },
    }
}
