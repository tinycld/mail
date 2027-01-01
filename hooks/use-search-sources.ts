import { createCollection, useLiveQuery } from '@tanstack/react-db'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useMemo } from 'react'
import type { SearchPart } from '../shared/search-form'
import { searchRequest } from '../shared/search-request'
import { useHealthFailure } from './use-health-failure'

type Connection = Parameters<typeof searchRequest>[0]

// A connection has 8 live searches, so one that no screen reads ends at once
const searchOf = (connection: Connection, part: SearchPart, limit: number) =>
    createCollection({ ...searchRequest(connection, part, limit), gcTime: 1 })

type Source = ReturnType<typeof searchOf>

/** The rows of one search, and the code of its failure. */
function useFound(source: Source | undefined) {
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['mail-search', source?.id ?? ''],
        query: q => (source ? q.from({ hit: source }) : null),
    })
    const failure = useHealthFailure(source)
    return {
        rows: source ? data : undefined,
        isReady: source ? isReady : true,
        failure: failure ?? (source && (isLoadingError || isCrashed) ? 'unknown' : null),
    }
}

/**
 * The searches of the parts that send a text, at most 2. A change of anything ends them and starts others. `attempt`
 * starts them again after a failure.
 */
export function useSearchSources(parts: SearchPart[], limit: number, attempt: number) {
    const db = useDb()
    if (db === null) throw new Error('A search needs a DataProvider above it')
    const { connection } = db
    const asked = JSON.stringify({ parts: parts.filter(part => part.text), limit, attempt })
    const sources = useMemo(() => {
        const wanted = JSON.parse(asked) as { parts: SearchPart[]; limit: number }
        return wanted.parts.map(part => searchOf(connection, part, wanted.limit))
    }, [connection, asked])
    return [useFound(sources[0]), useFound(sources[1])]
}
