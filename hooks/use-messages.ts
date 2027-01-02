import { and, eq } from '@tanstack/db'
import { useLiveInfiniteQuery, useLiveQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useNextPageWait } from '@tinycld/core/client/lib/use-next-page-wait'
import { useEffect, useRef } from 'react'
import { isIn } from '../lib/is-in'
import { reloadList, reloadSources } from '../lib/reload-lists'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'
import { THREAD_PAGE } from './use-thread'

/** G156: a message row comes with its text, so a page is small. */
const PAGE = 10

/**
 * The message rows of a thread, newest first, and the deliveries of `open`. One list for all cards: each live query is
 * a subscription, and a connection has 100 of them. The list reads until each card of `loaded` has its row, for the
 * sender and the first words of a closed card. A message row comes with its texts, and the page of a link loads each
 * state down to the linked one: it reads the rows of the newest page of the thread and of `open` only.
 */
export function useMessages(thread: string, loaded: string[], open: string[], isLinked: boolean) {
    const { messages, deliveries } = useMailCollections()
    // `loaded` is newest first
    const wanted = isLinked ? [...new Set([...loaded.slice(0, THREAD_PAGE), ...open])] : loaded
    const only = isLinked ? wanted.toSorted() : null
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
    // An old card that opens changes the query of a link: the rows of the other cards stay until the new ones are in.
    // A held row of a removed message cannot show: a card is drawn only for a state row of the thread, which is live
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
    const waitText = useNextPageWait(isShort && pages.isLoadingMore)

    const ofOpen = open.toSorted()
    const sent = useLiveQuery({
        queryKey: ['mail-deliveries', ofOpen.join(' ')],
        query: q => q.from({ d: deliveries }).where(({ d }) => isIn(d.message, ofOpen)),
    })
    return {
        byId,
        /** True for a closed card whose row the page of a link does not read. */
        isLeftOut: (id: string) => isLinked && !byId.has(id) && !wanted.includes(id),
        /** The text for a card whose row waits for the server, else null. */
        waitText,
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
