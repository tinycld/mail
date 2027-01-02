// The message of a link or of a search hit in its thread. A thread loads its newest messages only, so the pages load
// until the message is there
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useEffect } from 'react'
import { useMailCollections } from './use-mail-collections'
import type { useThread } from './use-thread'

export function useLinkedMessage(
    thread: ReturnType<typeof useThread>,
    id: string,
    message: string | undefined
) {
    const { states } = useMailCollections()
    // Its own row, so that a message that is gone, or that the person cannot read, loads no page
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['mail-linked-state', message ?? ''],
        query: q =>
            message
                ? q.from({ state: states }).where(({ state }) => eq(state.message, message))
                : null,
    })
    const isInThread = data?.[0]?.thread === id
    const isShort = isInThread && !thread.rows.some(row => row.message === message)
    const { pages } = thread
    const wantsPage = isShort && thread.isReady && pages.hasMore && !pages.isAsked
    const { fetch } = pages
    useEffect(() => {
        if (wantsPage) fetch()
    }, [wantsPage, fetch])
    /** True while the linked message can still come to the thread. A state that does not load ends the wait. */
    const isComing =
        Boolean(message) &&
        !isLoadingError &&
        !isCrashed &&
        !thread.rows.some(row => row.message === message) &&
        (!thread.isReady || !isReady || (isShort && pages.hasMore && !pages.isNextFailed))
    return { isComing }
}
