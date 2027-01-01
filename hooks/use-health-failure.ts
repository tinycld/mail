// Why a live query or a search failed. A subscription that the server ends later keeps its rows and its status, and only
// its health says that it ended
import { findProblems } from '@tanstack/db'
import { useCallback, useSyncExternalStore } from 'react'

interface Watched {
    health: Parameters<typeof findProblems>[0]
    on(event: 'health:change', listener: () => void): () => void
}

const codeOf = (problem: unknown) => {
    const { code, cause } = problem as { code?: unknown; cause?: { code?: unknown } }
    return String(cause?.code ?? code ?? 'unknown')
}

/** The code of the failure of `source`, or null. */
export function useHealthFailure(source: Watched | null | undefined) {
    const subscribe = useCallback(
        (listener: () => void) => source?.on('health:change', listener) ?? (() => {}),
        [source]
    )
    const failureOf = () => {
        // A live query has the problem of a subscription on the node of the source that it reads
        const [node] = source ? findProblems(source.health) : []
        const problem = node?.error ?? node?.failureReason
        return problem ? codeOf(problem) : null
    }
    return useSyncExternalStore(subscribe, failureOf, failureOf)
}
