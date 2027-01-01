import { and, eq, inArray, not } from '@tanstack/db'
import { useLiveInfiniteQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useEffect, useState } from 'react'
import { groupByThread } from '../lib/group-by-thread'
import { STATES_PAGE, wantsPage } from '../lib/list-step'
import { reloadList } from '../lib/reload-lists'
import type { SpecialFolder, ThreadListView } from '../lib/thread-view'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'
import { type Mailbox, useMailboxes } from './use-mailboxes'

// Starred and All Mail have the members of the views of IMAP
const NOT_IN_ALL: SpecialFolder[] = ['junk', 'trash', 'drafts']

// The server takes at most 100 values in a list. No person reads that many mailboxes
const MOST_IN_LIST = 100

/** No folder and no mailbox has the empty id, so a list with no id reads no row. */
const listOf = (ids: (string | undefined)[]) => {
    const known = ids.filter(id => id !== undefined)
    return known.length === 0 ? [''] : known.slice(0, MOST_IN_LIST)
}

/** What the server reads for a view: the folders or the mailboxes, and the folders that it leaves out. */
function scopeOf({ folder, mailboxes }: ThreadListView, list: Mailbox[]) {
    const shown = list.filter(box => mailboxes.includes(box.id))
    const foldersOf = (kind: SpecialFolder) => shown.map(box => box.folders[kind])
    if (folder !== 'starred' && folder !== 'all') {
        return { folders: listOf(foldersOf(folder)), mailboxes: null, except: null }
    }
    return {
        folders: null,
        mailboxes: listOf(mailboxes),
        except: listOf(NOT_IN_ALL.flatMap(foldersOf)),
    }
}

/**
 * The threads of a view, newest first. Nothing else reads the source of the list: until the server gives the threads of
 * a folder (G201), it reads the state of each message and groups them by thread here.
 */
export function useThreadList(view: ThreadListView) {
    const { states, threads, threadStates } = useMailCollections()
    const { list } = useMailboxes()
    const scope = scopeOf(view, list)
    const isStarredOnly = view.folder === 'starred'

    const query = useLiveInfiniteQuery(
        q => {
            let query = q
                .from({ state: states })
                .where(({ state }) =>
                    scope.folders
                        ? inArray(state.folder, scope.folders)
                        : and(
                              inArray(state.mailbox, scope.mailboxes),
                              not(inArray(state.folder, scope.except))
                          )
                )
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
                    subject: thread.subject,
                    snippet: thread.snippet,
                    participants: thread.participants,
                    hasAttachments: thread.has_attachments,
                    messages: thread.message_count,
                    unread: summary.unread,
                    stars: summary.flagged,
                }))
        },
        {
            queryKey: [
                'mail-thread-list',
                (scope.folders ?? scope.mailboxes ?? []).join(' '),
                (scope.except ?? []).join(' '),
                isStarredOnly,
                view.isUnreadOnly,
            ],
            pageSize: STATES_PAGE,
        }
    )

    const rows = groupByThread(query.data).map(row => ({
        ...row,
        isUnread: (row.unread ?? 0) > 0 || !row.seen,
        isStarred: (row.stars ?? 0) > 0 || row.flagged,
    }))
    const pages = useListPages(query, STATES_PAGE)

    // One step reads pages until it added enough threads: a long thread can fill a page alone
    const [step, setStep] = useState<{ list: unknown; pages: number; threads: number } | null>(null)
    // Each view starts with its own first step
    const start = step !== null && step.list === query.collection ? step : { pages: 0, threads: 0 }
    const isWanted =
        query.isReady &&
        !pages.isAsked &&
        !pages.isLoadingMore &&
        wantsPage({ pages: pages.count, threads: rows.length }, start, query.hasNextPage)
    const { fetch } = pages
    useEffect(() => {
        if (isWanted) fetch()
    }, [isWanted, fetch])

    return {
        rows,
        hasMore: pages.hasMore,
        isStopped: pages.isStopped,
        isLoadingMore: pages.isLoadingMore,
        isNextFailed: pages.isNextFailed,
        loadMore: () => {
            if (pages.isLoadingMore) return
            setStep({ list: query.collection, pages: pages.count, threads: rows.length })
            fetch()
        },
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
