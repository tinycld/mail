import { eq, inArray } from '@tanstack/db'
import { materialize, useLiveInfiniteQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { MOST_IN_LIST } from '../lib/list-scope'
import { DRAFTS_PAGE, MOST_DRAFTS } from '../lib/list-step'
import { reloadList } from '../lib/reload-lists'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'
import { usePageStep } from './use-page-step'

/**
 * The drafts of the mailboxes, newest first. A draft has no thread, so it is not in `use-thread-list`. This list reads
 * `messages`, whose rows come with their texts (G156). Each member of a mailbox reads each draft of it.
 */
export function useDrafts(mailboxes: string[]) {
    const { user } = useAuth()
    const { messages } = useMailCollections()
    const users = useUsers()
    const ids = mailboxes.length === 0 ? [''] : mailboxes.slice(0, MOST_IN_LIST)
    const query = useLiveInfiniteQuery(
        q =>
            q
                .from({ message: messages })
                .where(({ message }) => eq(message.direction, 'draft'))
                .where(({ message }) => inArray(message.mailbox, ids))
                .orderBy(({ message }) => message.received_at, 'desc')
                .orderBy(({ message }) => message.id, 'desc')
                .select(({ message }) => ({
                    id: message.id,
                    mailbox: message.mailbox,
                    subject: message.subject,
                    to: message.to_text,
                    snippet: message.snippet,
                    receivedAt: message.received_at,
                    hasAttachments: message.has_attachments,
                    sentBy: message.sent_by,
                    writer: materialize(
                        q
                            .from({ u: users })
                            .where(({ u }) => eq(u.id, message.sent_by))
                            .findOne()
                    ),
                })),
        { queryKey: ['mail-drafts', ids.join(' ')], pageSize: DRAFTS_PAGE }
    )
    const pages = useListPages(query, DRAFTS_PAGE, MOST_DRAFTS)
    const loadMore = usePageStep({
        list: query.collection,
        pages,
        rows: query.data.length,
        isReady: query.isReady,
        pageSize: DRAFTS_PAGE,
        most: MOST_DRAFTS,
    })
    return {
        rows: query.data.map(row => ({
            ...row,
            // Null for an own draft
            author:
                row.sentBy === user.id
                    ? null
                    : `Draft of ${row.writer?.name || 'a removed person'}`,
        })),
        hasMore: pages.hasMore,
        isStopped: pages.isStopped,
        isLoadingMore: pages.isLoadingMore,
        isNextFailed: pages.isNextFailed,
        loadMore,
        isReady: query.isReady,
        isError: query.isLoadingError || query.isCrashed,
        retry: () => {
            reloadList([messages, users], query.collection).catch(error =>
                logFailure('mail.drafts', error)
            )
        },
    }
}

export type DraftRowData = ReturnType<typeof useDrafts>['rows'][number]
