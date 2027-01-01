import { useFerrobase } from '@ferrobase/client/react'
import { useQuery } from '@tanstack/react-query'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { loadBody } from '../lib/load-body'
import type { Message } from './use-messages'

// A body that does not come ends in "Try again", and not in a loader with no end
const MOST_WAIT_MS = 60_000

export function useMessageBody(message: Pick<Message, 'id' | 'parts'>) {
    const serverFetch = useServerFetch()
    const { connection } = useFerrobase()
    const { data, isError, refetch } = useQuery({
        queryKey: ['mail-body', message.id],
        queryFn: async ({ signal }) => {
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
    return { body: data, isError, retry: () => void refetch() }
}
