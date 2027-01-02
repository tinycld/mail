import { eq, inArray, not } from '@tanstack/db'
import { useLiveInfiniteQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { groupByThread } from '../lib/group-by-thread'
import { scopeOf } from '../lib/list-scope'
import { STATES_PAGE } from '../lib/list-step'
import { reloadList, reloadSources } from '../lib/reload-lists'
import type { ThreadListView } from '../lib/thread-view'
import { useListBuild } from './use-list-build'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'
import { useMailboxes } from './use-mailboxes'
import { usePageStep } from './use-page-step'

/**
 * The threads of a view, newest first. Nothing else reads the source of the list: until the server gives the threads of
 * a folder (G201), it reads the state of each message and groups them by thread here.
 */
export function useThreadList(view: ThreadListView) {
    const { states, threads, threadStates } = useMailCollections()
    const { list } = useMailboxes()
    const scope = scopeOf(view, list)
    const isStarredOnly = view.folder === 'starred'
    const { build, rebuild } = useListBuild()

    const query = useLiveInfiniteQuery(
        q => {
            let query = q
                .from({ state: states })
                .where(({ state }) =>
                    scope.folders
                        ? inArray(state.folder, scope.folders)
                        : inArray(state.mailbox, scope.mailboxes)
                )
            for (const part of scope.except) {
                query = query.where(({ state }) => not(inArray(state.folder, part)))
            }
            if (isStarredOnly) query = query.where(({ state }) => eq(state.flagged, true))
            if (view.isUnreadOnly) query = query.where(({ state }) => eq(state.seen, false))
            return query
                .orderBy(({ state }) => state.received_at, 'desc')
                .orderBy(({ state }) => state.id, 'desc')
                .leftJoin({ thread: threads }, ({ state, thread }) => eq(state.thread, thread.id))
                .leftJoin({ summary: threadStates }, ({ state, summary }) =>
                    eq(state.thread, summary.thread)
                )
                .select(({ state, thread, summary }) => ({
                    id: state.id,
                    thread: state.thread,
                    mailbox: state.mailbox,
                    seen: state.seen,
                    flagged: state.flagged,
                    receivedAt: state.received_at,
                    latest_subject: thread.latest_subject,
                    snippet: thread.snippet,
                    senders: thread.senders,
                    hasAttachments: thread.has_attachments,
                    messages: thread.message_count,
                    stars: summary.flagged,
                }))
        },
        {
            queryKey: [
                'mail-thread-list',
                (scope.folders ?? scope.mailboxes ?? []).join(' '),
                scope.except.flat().join(' '),
                isStarredOnly,
                view.isUnreadOnly,
                build,
            ],
            pageSize: STATES_PAGE,
        }
    )

    const rows = groupByThread(query.data).map(row => ({
        ...row,
        isStarred: (row.stars ?? 0) > 0 || row.flagged,
    }))
    const pages = useListPages(query)

    const loadMore = usePageStep({
        list: query.collection,
        pages,
        rows: rows.length,
        isReady: query.isReady,
    })

    return {
        rows,
        hasMore: pages.hasMore,
        isStopped: pages.isStopped,
        isStale: pages.isStale,
        reloadStale: () => {
            reloadSources([states, threads, threadStates]).catch(error =>
                logFailure('mail.threads', error)
            )
        },
        isLoadingMore: pages.isLoadingMore,
        isNextFailed: pages.isNextFailed,
        loadMore,
        rebuild,
        isReady: query.isReady,
        isError: query.isLoadingError || query.isCrashed,
        retry: () => {
            reloadList([states, threads, threadStates], query.collection).catch(error =>
                logFailure('mail.threads', error)
            )
        },
    }
}

export type ThreadRowData = ReturnType<typeof useThreadList>['rows'][number]
