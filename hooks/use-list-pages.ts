import { useState } from 'react'
import { isListStopped } from '../lib/list-step'

interface Pages {
    collection: object | undefined
    pages: unknown[]
    hasNextPage: boolean
    isFetchingNextPage: boolean
    fetchNextPage: () => Promise<void>
}

interface Ask {
    /** The live query that the page is of. Another view has another one. */
    list: object | undefined
    pages: number
    isSettled: boolean
}

/** The next page of a list of mail: whether there is one, whether it failed, and how to ask for it. */
export function useListPages(query: Pages, pageSize: number, most?: number) {
    // A page that fails gives no error: the list only stays as long as it was
    const [asked, setAsked] = useState<Ask | null>(null)
    const own = asked?.list === query.collection ? asked : null
    const count = query.pages.length
    const isStopped = isListStopped(count, pageSize, query.hasNextPage, most)
    const hasMore = query.hasNextPage && !isStopped
    // A fetch is not over when its rows show: a call before its end does nothing
    const isBusy = own !== null && !own.isSettled
    const isFailed = own !== null && own.pages > count
    return {
        count,
        hasMore,
        isStopped,
        isLoadingMore: query.isFetchingNextPage || isBusy,
        isNextFailed: hasMore && isFailed && !isBusy,
        isAsked: isBusy || isFailed,
        fetch: () => {
            const ask = { list: query.collection, pages: count + 1, isSettled: false }
            setAsked(ask)
            void query.fetchNextPage().then(() =>
                // Not when a later ask took its place
                setAsked(now => (now === ask ? { ...ask, isSettled: true } : now))
            )
        },
    }
}
