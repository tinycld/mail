import { ferrobaseSearch } from '@ferrobase/client'
import { and, eq, type FilterExpr, gte, lte, type RowRefs } from '@ferrobase/client/schema'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import mailproto from '../shared/mailproto'
import type { IndexField, SearchPart, SearchWhere } from '../shared/search-form'

type Connection = Parameters<typeof ferrobaseSearch>[0]['connection']

/** The filter of the server, or none: `and` of nothing is no filter. */
function filterOf(where: SearchWhere) {
    if (Object.keys(where).length === 0) return undefined
    return (message: RowRefs<typeof mailproto.messages>) => {
        const filters: FilterExpr[] = []
        if (where.mailbox) filters.push(eq(message.mailbox, where.mailbox))
        if (where.hasFiles) filters.push(eq(message.has_attachments, true))
        if (where.after !== undefined) filters.push(gte(message.received_at, where.after))
        if (where.before !== undefined) filters.push(lte(message.received_at, where.before))
        return and(...filters)
    }
}

/** The live search of one part. Its rows are whole messages, with their texts (G122, G156). */
function searchOf(connection: Connection, part: SearchPart, limit: number) {
    return createCollection({
        ...ferrobaseSearch({
            connection,
            package: 'mailproto',
            collection: mailproto.messages,
            text: part.text,
            prefix: part.prefix,
            fields: part.fields as [IndexField, ...IndexField[]] | undefined,
            where: filterOf(part.where),
            orderBy: [
                { field: 'received_at', direction: 'desc' },
                { field: 'id', direction: 'desc' },
            ],
            limit,
            snippets: [
                { field: 'body_text', tokens: 24 },
                { field: 'attachment_text', tokens: 24 },
            ],
        }),
        // A connection has 8 live searches, so one that no screen reads ends at once
        gcTime: 1,
    })
}

type Source = ReturnType<typeof searchOf>

/** The rows of one search, and the code of its failure. */
function useFound(source: Source | undefined) {
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['mail-search', source?.id ?? ''],
        query: q => (source ? q.from({ hit: source }) : null),
    })
    // A live search that ends later keeps its rows, and only its health says why
    const subscribe = useCallback(
        (listener: () => void) => source?.on('health:change', listener) ?? (() => {}),
        [source]
    )
    const failureOf = () => {
        const problem = source?.health.error ?? source?.health.failureReason
        return problem ? String((problem as { code?: unknown }).code ?? 'unknown') : null
    }
    const failure = useSyncExternalStore(subscribe, failureOf, failureOf)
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
