import { and, eq, gte, lt, not } from '@tanstack/db'
import { useLiveInfiniteQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import type { Destination } from '../lib/closed-text'
import { reloadList } from '../lib/reload-lists'
import { useDestinations } from './use-destinations'
import { useDomains } from './use-domains'
import { useLastComplete } from './use-last-complete'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'

const PAGE = 25
const BY_NAME = { direction: 'asc', stringSort: 'lexical' } as const

export interface ClosedAddress {
    id: string
    localPart: string
    domain: string
    mailbox: string | null
    old: Destination
}

/** What a person types, as the start of the part of an address before the `@`. */
const startOf = (typed: string) => typed.trim().toLowerCase().split('@')[0] ?? ''

/** The closed addresses of the organization by name, one page at a time. */
export function useClosedList(typed: string) {
    const { addresses } = useMailCollections()
    const { names } = useDomains()
    const start = startOf(typed)
    const query = useLiveInfiniteQuery(
        q => {
            const closed = q
                .from({ a: addresses })
                .where(({ a }) => eq(a.closed, true))
                // The delete of a mailbox renames its addresses to free their names, and they go with the mailbox
                .where(({ a }) =>
                    not(and(gte(a.local_part, 'DELETED-'), lt(a.local_part, 'DELETED.')))
                )
            const found = start
                ? closed.where(({ a }) =>
                      and(gte(a.local_part, start), lt(a.local_part, `${start}\uffff`))
                  )
                : closed
            return found.orderBy(({ a }) => a.local_part, BY_NAME).orderBy(({ a }) => a.id, BY_NAME)
        },
        { queryKey: ['mail-closed-addresses', start], pageSize: PAGE }
    )
    const pages = useListPages(query)
    const { destinationOf, isReady } = useDestinations(
        query.data.map(a => ({ mailbox: a.mailbox, group: a.group_id }))
    )
    const rows: ClosedAddress[] = query.data.map(a => ({
        id: a.id,
        localPart: a.local_part,
        domain: names.get(a.domain) ?? '',
        mailbox: a.mailbox,
        old: destinationOf({ mailbox: a.mailbox, group: a.group_id }),
    }))
    // A new search or page starts the reads again: the screen keeps the cards that it had
    const shown = useLastComplete(query.isReady && isReady, { rows, start })
    return {
        rows: shown?.rows ?? [],
        /** The rows are of this search. Not of the one that is typed while the server answers. */
        isSearch: Boolean(shown?.start),
        isReady: shown !== undefined,
        isError: query.isLoadingError || query.isCrashed,
        hasMore: pages.hasMore,
        isLoadingMore: pages.isLoadingMore,
        loadMore: pages.fetch,
        retry: () => {
            reloadList([addresses], query.collection).catch(error =>
                logFailure('mail.closed-addresses', error)
            )
        },
    }
}
