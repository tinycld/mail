import { useFerrobase } from '@ferrobase/client/react'
import { useQuery } from '@tanstack/react-query'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { type Body, loadBody } from '../lib/load-body'
import { mayHaveHtml } from '../shared/attachments'
import type { Message } from './use-messages'

// A body that does not come ends in "Try again", and not in a loader with no end
const MOST_WAIT_MS = 60_000

const TEXT_ONLY: Body = { html: null, shown: [] }

/**
 * The HTML of a message, when it has one. `isWanted` is false while the card waits for its turn: a body that is here
 * already stays.
 */
export function useMessageBody(message: Message | undefined, isWanted: boolean) {
    const serverFetch = useServerFetch()
    const { connection } = useFerrobase()
    const isTextOnly = message !== undefined && !mayHaveHtml(message.parts)
    // The server gives nothing of a message with a virus
    const isBlocked = message?.verdict === 'virus'
    const { data, isError, refetch } = useQuery({
        queryKey: ['mail-body', message?.id ?? ''],
        enabled: isWanted && message !== undefined && !isTextOnly && !isBlocked,
        queryFn: async ({ signal }) => {
            if (!message) throw new Error('no message to load')
            const ends = new AbortController()
            const end = () => ends.abort()
            const timer = setTimeout(end, MOST_WAIT_MS)
            signal.addEventListener('abort', end)
            try {
                return await loadBody({
                    id: message.id,
                    parts: message.parts,
                    serverFetch,
                    imageToken: async () => {
                        const answer = await connection.call('mail.imageToken', {
                            message: message.id,
                        })
                        return (answer as { token: string }).token
                    },
                    signal: ends.signal,
                })
            } finally {
                clearTimeout(timer)
            }
        },
        retry: false,
        // Offline, the default waits with no end
        networkMode: 'always',
        // The token of the images ends after 10 minutes, so each new card asks again
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
    })
    const body = isTextOnly ? TEXT_ONLY : data
    return {
        body,
        isError,
        /** True when nothing more comes by itself: there is a body, no body to have, or a refusal. */
        isSettled: body !== undefined || isError || isBlocked,
        retry: () => void refetch(),
    }
}
