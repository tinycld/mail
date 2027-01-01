import { ferrobaseAggregate } from '@ferrobase/client'
import { and, eq, inList, or } from '@ferrobase/client/schema'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { isKept, numbersOf } from '../lib/folder-counts'
import mailproto from '../shared/mailproto'
import type { Mailbox } from './use-mailboxes'

// The folders that show a number. The inbox counts the unread messages, the others each message
type Counted = 'inbox' | 'drafts' | 'junk' | 'trash'

// The server takes at most 100 values in a list
const MOST_IN_LIST = 100

function countFolders({ connection, closed }: Db, kind: Counted, ids: string[]) {
    const parts = Array.from({ length: Math.ceil(ids.length / MOST_IN_LIST) }, (_, part) =>
        ids.slice(part * MOST_IN_LIST, (part + 1) * MOST_IN_LIST)
    )
    const counts = createCollection(
        ferrobaseAggregate({
            connection,
            package: 'mailproto',
            collection: mailproto.states,
            where: row => {
                const inFolders = or(...parts.map(part => inList(row.folder, part)))
                return kind === 'inbox' ? and(inFolders, eq(row.seen, false)) : inFolders
            },
            groupBy: ['folder'],
            measures: [{ fn: 'count', as: 'messages' }],
        })
    )
    closed.addEventListener('abort', () => void counts.cleanup({ dependents: true }))
    return counts
}

interface Shared {
    key: string
    place: string
    counts: ReturnType<typeof countFolders>
}

// A connection has at most 16 aggregates, so each kind has one for all mailboxes
const countsOf = new WeakMap<Db, Map<Counted, Shared>>()

function sharedCounts(db: Db, kind: Counted, key: string, place: string) {
    const kinds = countsOf.get(db) ?? new Map<Counted, Shared>()
    countsOf.set(db, kinds)
    const known = kinds.get(kind)
    if (known && isKept(known, { key, place }, known.counts.health.hasErrors)) return known.counts
    const counts = countFolders(db, kind, key.split(' '))
    kinds.set(kind, { key, place, counts })
    return counts
}

/** The live number of each folder of one kind, by the id of the folder. */
function useKindCounts(kind: Counted, mailboxes: Mailbox[]) {
    const db = useDb()
    if (db === null) throw new Error('The counts need a DataProvider above them')
    const key = mailboxes
        .map(box => box.folders[kind])
        .filter(id => id !== undefined)
        .toSorted()
        .join(' ')
    const { pathname, params } = useUrl()
    const place = `${pathname}?${JSON.stringify(params)}`
    const counts = key ? sharedCounts(db, kind, key, place) : null
    const { data, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['mail-folder-counts', kind, counts?.id ?? ''],
        query: q => (counts ? q.from({ group: counts }) : null),
    })
    return numbersOf(data, isLoadingError || isCrashed || counts?.health.hasErrors === true)
}

/** The numbers of the sidebar, by the id of the folder. The server counts, so the sidebar reads no message. */
export function useFolderCounts(mailboxes: Mailbox[]) {
    const inbox = useKindCounts('inbox', mailboxes)
    const drafts = useKindCounts('drafts', mailboxes)
    const junk = useKindCounts('junk', mailboxes)
    const trash = useKindCounts('trash', mailboxes)
    return new Map([...inbox, ...drafts, ...junk, ...trash])
}
