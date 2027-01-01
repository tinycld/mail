import { and, eq, inArray, or } from '@tanstack/db'
import { useLiveInfiniteQuery, useLiveQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useEffect, useRef } from 'react'
import { MOST_IN_LIST } from '../lib/list-scope'
import { reloadList, reloadSources } from '../lib/reload-lists'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'

/** G156: a message row comes with its text, so a page is small. */
const PAGE = 10

/** At least one list, and a list of no id still names one, so that a query with it reads no row. */
function listsOf(ids: string[]): [string[], ...string[][]] {
    const sorted = ids.toSorted()
    const [first = '', ...others] = sorted.slice(0, MOST_IN_LIST)
    const more = Array.from(
        { length: Math.max(Math.ceil(sorted.length / MOST_IN_LIST) - 1, 0) },
        (_, at) => sorted.slice((at + 1) * MOST_IN_LIST, (at + 2) * MOST_IN_LIST)
    )
    return [[first, ...others], ...more]
}

function isIn(field: Parameters<typeof inArray>[0], [first, ...more]: ReturnType<typeof listsOf>) {
    const one = inArray(field, first)
    const [two, ...rest] = more.map(list => inArray(field, list))
    return two ? or(one, two, ...rest) : one
}

/**
 * The message rows of a thread, newest first, and the deliveries of `open`. One list for all cards: each live query is
 * a subscription, and a connection has 100 of them. A message row comes with its texts: the page of a link reads those of
 * `open` only, because its thread has loaded each state down to the linked one. Else the list reads until each card of
 * `loaded` has its row, for the sender and the first words of a closed card.
 */
export function useMessages(thread: string, loaded: string[], open: string[], isLinked: boolean) {
    const { messages, deliveries } = useMailCollections()
    const wanted = isLinked ? open : loaded
    const only = isLinked ? listsOf(open) : null
    const query = useLiveInfiniteQuery(
        q =>
            q
                .from({ message: messages })
                .where(({ message }) => {
                    const ofThread = eq(message.thread, thread)
                    return only ? and(ofThread, isIn(message.id, only)) : ofThread
                })
                .orderBy(({ message }) => message.received_at, 'desc')
                .orderBy(({ message }) => message.id, 'desc'),
        { queryKey: ['mail-messages', thread, only?.join(' ') ?? ''], pageSize: PAGE }
    )
    const pages = useListPages(query)
    // A card that opens changes the query of a link: the rows of the other cards stay until the new ones are in
    const held = useRef(new Map<string, (typeof query.data)[number]>())
    if (!isLinked) held.current.clear()
    for (const row of query.data) held.current.set(row.id, row)
    // A new map each time: one that is changed in place looks the same to the cards
    const byId = new Map(held.current)
    const isShort = wanted.some(id => !byId.has(id))
    const wantsPage = isShort && query.isReady && pages.hasMore && !pages.isAsked
    const { fetch } = pages
    useEffect(() => {
        if (wantsPage) fetch()
    }, [wantsPage, fetch])

    const lists = listsOf(open)
    const sent = useLiveQuery({
        queryKey: ['mail-deliveries', lists.join(' ')],
        query: q => q.from({ d: deliveries }).where(({ d }) => isIn(d.message, lists)),
    })
    return {
        byId,
        isStale: pages.isStale,
        reloadStale: () => {
            reloadSources([messages]).catch(error => logFailure('mail.messages', error))
        },
        deliveriesOf: (id: string) => (sent.data ?? []).filter(row => row.message === id),
        /** False while a row of a card can still come. */
        isReady: query.isReady && !(isShort && pages.hasMore),
        // A card whose row cannot come, also with a full connection, has an error and not an endless wait
        isError:
            query.isLoadingError ||
            query.isCrashed ||
            pages.isNextFailed ||
            (isShort && pages.isStopped),
        retry: () => {
            // A first load that the server refused has no next page: the list is read again
            if (query.isReady && (pages.isNextFailed || pages.isStopped)) return pages.fetch()
            reloadList([messages], query.collection).catch(error =>
                logFailure('mail.messages', error)
            )
        },
    }
}

export type Message = NonNullable<ReturnType<ReturnType<typeof useMessages>['byId']['get']>>
export type Delivery = ReturnType<ReturnType<typeof useMessages>['deliveriesOf']>[number]
