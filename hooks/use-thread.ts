import { eq } from '@tanstack/db'
import { useLiveInfiniteQuery, useLiveQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { reloadList, reloadSources } from '../lib/reload-lists'
import { useListBuild } from './use-list-build'
import { useListPages } from './use-list-pages'
import { useMailCollections } from './use-mail-collections'

export const THREAD_PAGE = 25

/**
 * The messages of a thread, newest first, as their states: a message row comes with its texts, so only an open card
 * reads one.
 */
export function useThread(id: string) {
    const { states, messages } = useMailCollections()
    const { build, rebuild } = useListBuild()
    const query = useLiveInfiniteQuery(
        q =>
            q
                .from({ state: states })
                .where(({ state }) => eq(state.thread, id))
                .orderBy(({ state }) => state.received_at, 'desc')
                .orderBy(({ state }) => state.id, 'desc')
                .select(({ state }) => ({
                    id: state.id,
                    message: state.message,
                    mailbox: state.mailbox,
                    folder: state.folder,
                    flagged: state.flagged,
                    seen: state.seen,
                    receivedAt: state.received_at,
                })),
        { queryKey: ['mail-thread', id, build], pageSize: THREAD_PAGE }
    )
    // The subject is that of the first message: a thread row has it in lower case. G156: the query gets the full row
    const {
        data: first,
        isLoadingError: isSubjectFailed,
        collection: subjectQuery,
    } = useLiveQuery({
        queryKey: ['mail-first-of-thread', id],
        query: q =>
            q
                .from({ message: messages })
                .where(({ message }) => eq(message.thread, id))
                .orderBy(({ message }) => message.received_at, 'asc')
                .limit(1),
    })
    const pages = useListPages(query)
    return {
        rows: query.data,
        // Undefined while the message loads: "(no subject)" is only for a message that has none
        subjectRow: first?.[0] ? { subject: first[0].subject } : undefined,
        mailbox: query.data[0]?.mailbox,
        pages,
        rebuild,
        reloadStale: () => {
            reloadSources([states]).catch(error => logFailure('mail.thread', error))
        },
        /** For a card that reads its message again: a refusal took the subject too. */
        retrySubject: () => {
            if (!isSubjectFailed) return
            reloadList([messages], subjectQuery).catch(error => logFailure('mail.subject', error))
        },
        isReady: query.isReady,
        isError: query.isLoadingError || query.isCrashed,
        retry: () => {
            reloadList([states], query.collection).catch(error => logFailure('mail.thread', error))
        },
    }
}

export type ThreadMessage = ReturnType<typeof useThread>['rows'][number]
