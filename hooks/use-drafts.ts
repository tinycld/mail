import { eq, inArray } from '@tanstack/db'
import { useLiveInfiniteQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { DRAFTS_PAGE } from '../lib/list-step'
import { reloadList } from '../lib/reload-lists'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'

/**
 * The drafts of the mailboxes, newest first. A draft has no thread, so it is not in `use-thread-list`. This list reads
 * `messages`, whose rows come with their texts (G156).
 */
export function useDrafts(mailboxes: string[]) {
    const { messages } = useMailCollections()
    const ids = mailboxes.length === 0 ? [''] : mailboxes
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
                })),
        { queryKey: ['mail-drafts', ids.join(' ')], pageSize: DRAFTS_PAGE }
    )
    const pages = useListPages(query, DRAFTS_PAGE)
    return {
        rows: query.data,
        hasMore: pages.hasMore,
        isStopped: pages.isStopped,
        isLoadingMore: pages.isLoadingMore,
        isNextFailed: pages.isNextFailed,
        loadMore: () => {
            if (!pages.isLoadingMore) pages.fetch()
        },
        isReady: query.isReady,
        isError: query.isLoadingError || query.isCrashed,
        retry: () => {
            reloadList([messages], query.collection).catch(error =>
                logFailure('mail.drafts', error)
            )
        },
    }
}

export type DraftRowData = ReturnType<typeof useDrafts>['rows'][number]
