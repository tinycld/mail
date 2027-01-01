import { inArray, or } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useState } from 'react'
import { MOST_IN_LIST } from '../lib/list-scope'
import { reloadList } from '../lib/reload-lists'
import { useMailCollections } from './use-mail-collections'

const listsOf = (ids: string[]) =>
    Array.from({ length: Math.ceil(ids.length / MOST_IN_LIST) }, (_, at) =>
        ids.slice(at * MOST_IN_LIST, (at + 1) * MOST_IN_LIST)
    )

/**
 * The message rows of the open cards, with their texts, and the deliveries of those that went out. One query for all
 * cards: each live query is a subscription, and a connection has 100 of them.
 */
export function useMessages(ids: string[]) {
    const { messages, deliveries } = useMailCollections()
    // A list of no id still names one, so that the query reads no row
    const [first = [''], ...more] = listsOf(ids.toSorted())
    const lists = [first, ...more]
    const query = useLiveQuery({
        queryKey: ['mail-messages', lists.join(' ')],
        query: q =>
            q.from({ message: messages }).where(({ message }) => {
                const [one, two, ...rest] = lists.map(list => inArray(message.id, list))
                if (!one) return inArray(message.id, first)
                return two ? or(one, two, ...rest) : one
            }),
    })
    const sent = useLiveQuery({
        queryKey: ['mail-deliveries', lists.join(' ')],
        query: q =>
            q.from({ d: deliveries }).where(({ d }) => {
                const [one, two, ...rest] = lists.map(list => inArray(d.message, list))
                if (!one) return inArray(d.message, first)
                return two ? or(one, two, ...rest) : one
            }),
    })
    const rows = useKept(query.data ?? [], query.isReady)
    return {
        byId: new Map(rows.map(row => [row.id, row])),
        deliveriesOf: (id: string) => (sent.data ?? []).filter(row => row.message === id),
        isReady: query.isReady,
        isError: query.isLoadingError || query.isCrashed,
        retry: () => {
            reloadList([messages], query.collection).catch(error =>
                logFailure('mail.messages', error)
            )
        },
    }
}

/** While the query for another set of cards loads, the rows of the cards that stay open are still there. */
function useKept<Row extends { id: string }>(rows: Row[], isReady: boolean): Row[] {
    const [kept, setKept] = useState<Row[]>([])
    const isSame = kept.length === rows.length && rows.every((row, at) => row === kept[at])
    if (isReady && !isSame) setKept(rows)
    if (isReady) return rows
    const here = new Set(rows.map(row => row.id))
    return [...rows, ...kept.filter(row => !here.has(row.id))]
}

export type Message = NonNullable<ReturnType<ReturnType<typeof useMessages>['byId']['get']>>
