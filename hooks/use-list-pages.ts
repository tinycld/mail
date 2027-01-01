import { useState } from 'react'
import { isListStopped } from '../lib/list-step'

interface Pages {
    pages: unknown[]
    hasNextPage: boolean
    isFetchingNextPage: boolean
    fetchNextPage: () => Promise<void>
}

/** The next page of a list of mail: whether there is one, whether it failed, and how to ask for it. */
export function useListPages(query: Pages, pageSize: number) {
    // A page that fails gives no error: the list only stays as long as it was
    const [asked, setAsked] = useState(1)
    const count = query.pages.length
    const isStopped = isListStopped(count, pageSize, query.hasNextPage)
    const hasMore = query.hasNextPage && !isStopped
    return {
        count,
        hasMore,
        isStopped,
        isLoadingMore: query.isFetchingNextPage,
        isNextFailed: hasMore && asked > count && !query.isFetchingNextPage,
        isAsked: asked > count,
        fetch: () => {
            setAsked(count + 1)
            void query.fetchNextPage()
        },
    }
}
