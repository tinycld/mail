import { eq, inArray, or } from '@tanstack/db'
import { useLiveInfiniteQuery, useLiveQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useNextPageWait } from '@tinycld/core/client/lib/use-next-page-wait'
import { useEffect } from 'react'
import { MOST_IN_LIST } from '../lib/list-scope'
import { reloadList, reloadSources } from '../lib/reload-lists'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'

/** G156: a message row comes with its text, so a page is small. */
const PAGE = 10

const listsOf = (ids: string[]) =>
    Array.from({ length: Math.ceil(ids.length / MOST_IN_LIST) }, (_, at) =>
        ids.slice(at * MOST_IN_LIST, (at + 1) * MOST_IN_LIST)
    )

/**
 * The message rows of a thread, newest first, until each card of `wanted` has its row, and the deliveries of `open`.
 * One list for all cards: each live query is a subscription, and a connection has 100 of them.
 */
export function useMessages(thread: string, wanted: string[], open: string[]) {
    const { messages, deliveries } = useMailCollections()
    const query = useLiveInfiniteQuery(
        q =>
            q
                .from({ message: messages })
                .where(({ message }) => eq(message.thread, thread))
                .orderBy(({ message }) => message.received_at, 'desc')
                .orderBy(({ message }) => message.id, 'desc'),
        { queryKey: ['mail-messages', thread], pageSize: PAGE }
    )
    const pages = useListPages(query)
    const byId = new Map(query.data.map(row => [row.id, row]))
    const isShort = wanted.some(id => !byId.has(id))
    const wantsPage = isShort && query.isReady && pages.hasMore && !pages.isAsked
    const { fetch } = pages
    useEffect(() => {
        if (wantsPage) fetch()
    }, [wantsPage, fetch])
    const waitText = useNextPageWait(isShort && pages.isLoadingMore)

    // A list of no id still names one, so that the query reads no row
    const [first = [''], ...more] = listsOf(open.toSorted())
    const lists = [first, ...more]
    const sent = useLiveQuery({
        queryKey: ['mail-deliveries', lists.join(' ')],
        query: q =>
            q.from({ d: deliveries }).where(({ d }) => {
                const [one, two, ...rest] = lists.map(list => inArray(d.message, list))
                if (!one) return inArray(d.message, first)
                return two ? or(one, two, ...rest) : one
            }),
    })
    return {
        byId,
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
