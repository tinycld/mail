// The live search that the screen asks of `mailproto/messages`. The rights test sends the same request
import { ferrobaseSearch } from '@ferrobase/client'
import { and, eq, type FilterExpr, gte, lte, type RowRefs } from '@ferrobase/client/schema'
import mailproto from './mailproto'
import type { IndexField, SearchPart, SearchWhere } from './search-form'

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

/** The config of the search collection of one part. Its rows are whole messages, with their texts (G122, G156). */
export function searchRequest(connection: Connection, part: SearchPart, limit: number) {
    return ferrobaseSearch({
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
    })
}
