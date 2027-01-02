// What the screen makes of the rows of a search: the join of two parts, the filters that run on the device, the texts
// that say what was searched, and the address of a search.
import {
    EMPTY_SEARCH,
    hasWordStarting,
    type IndexField,
    SEARCH_FOLDERS,
    type SearchForm,
    type SearchPart,
    WITHIN,
} from '../shared/search-form'
import type { SpecialFolder } from './thread-view'

/** Hits of one page. A hit comes with the full row of its message, with its texts (G122, G156), so a page is small. */
export const HITS_PAGE = 10
export const MOST_PAGES = 5

type Found = { id: string; received_at: number } & Partial<Record<IndexField, string | null>>

/**
 * The messages that each sent part found. A part that sent nothing only has its one-letter term. Each part with rows is a
 * window of `limit` rows, newest first, so the join of two full windows can miss older mail.
 */
export function joinParts<Row extends Found>(
    found: { part: SearchPart; rows?: readonly Row[] }[],
    limit: number
) {
    const [first = [], ...others] = found.flatMap(({ rows }) => (rows ? [rows] : []))
    const ids = others.map(rows => new Set(rows.map(row => row.id)))
    const hits = first
        .filter(row => ids.every(set => set.has(row.id)))
        .filter(row =>
            found.every(
                ({ part }) => !part.letter || hasWordStarting(row, part.letter, part.fields)
            )
        )
        .toSorted((a, b) => b.received_at - a.received_at || b.id.localeCompare(a.id))
    return { hits, isFull: found.some(({ rows }) => rows !== undefined && rows.length >= limit) }
}

interface HitState {
    folder: string
    flagged: boolean
}

/** The hits of a folder, by their state rows. With no folder, each hit. */
export function inFolder<Row extends { id: string }>(
    hits: Row[],
    folder: SearchForm['folder'],
    states: ReadonlyMap<string, HitState>,
    specialOf: ReadonlyMap<string, SpecialFolder>
) {
    if (!folder) return hits
    return hits.filter(hit => {
        const state = states.get(hit.id)
        if (!state) return false
        return folder === 'starred' ? state.flagged : specialOf.get(state.folder) === folder
    })
}

interface Searched {
    count: number
    limit: number
    /** A part has as many rows as its limit. */
    isFull: boolean
    /** A filter on the device, or a join, made the list from the windows. */
    isNarrowed: boolean
    /** The inputs of the parts that the server searched. */
    labels: string[]
    /** No button shows more. */
    isLast?: boolean
    /** A list of filters with no word. */
    isListed?: boolean
}

/** What the person must know about a result that is a window, or null for one that has every match. */
export function searchNote(searched: Searched) {
    const { count, limit, isFull, isNarrowed, labels, isLast, isListed } = searched
    if (!isFull) return null
    const window = `the newest ${limit} ${isListed ? 'messages' : 'hits'}`
    const of = labels.length > 1 ? ` of ${labels.join(' and of ')}` : ''
    const way = isListed ? ' Set a date to find older mail.' : ' Add a word.'
    const older = `Older mail can match.${isLast ? way : ''}`
    if (count === 0) return `No match in ${window}${of}. ${older}`
    if (isNarrowed) return `${count} in ${window}${of}. ${older}`
    return `These are ${window}. ${older}`
}

/** What the row of a hit says of its folder. Nothing for the inbox. */
export function folderLabel(folder: { special?: SpecialFolder | null; name: string } | undefined) {
    if (!folder) return null
    return folder.special ? FOLDER_NAMES[folder.special] : folder.name
}

const FOLDER_NAMES: Record<SpecialFolder, string | null> = {
    inbox: null,
    sent: 'Sent',
    drafts: 'Drafts',
    archive: 'Archive',
    junk: 'Spam',
    trash: 'Trash',
}

interface Snipped {
    snippet?: string | null
    _snippets?: { body_text?: readonly string[]; attachment_text?: readonly string[] }
}

export interface SnippetPiece {
    key: string
    text: string
    isHit: boolean
}

/** The pieces of the text of a hit: plain texts, with the matched words at the odd places. Never markup. */
export function snippetOf({ snippet, _snippets }: Snipped): SnippetPiece[] {
    const marked = [_snippets?.body_text, _snippets?.attachment_text].find(
        pieces => pieces && pieces.length > 1
    )
    return (marked ?? [snippet ?? '']).map((text, at) => ({
        key: String(at),
        text,
        isHit: at % 2 === 1,
    }))
}

export interface Search {
    form: SearchForm
    pages: number
    /** The address has the search of another person, which the hook takes out of it. */
    isOfAnother?: boolean
}

const oneOf = <T extends string>(values: readonly T[], value: string | undefined, other: T) =>
    values.find(each => each === value) ?? other

/** The search of the parameters of the page. A value that no screen writes counts as none. */
export function searchOfParams(params: Record<string, string | undefined>): Search {
    return {
        form: {
            q: params.q ?? '',
            from: params.from ?? '',
            to: params.to ?? '',
            subject: params.subject ?? '',
            body: params.body ?? '',
            within: oneOf(WITHIN, params.within, EMPTY_SEARCH.within),
            date: params.date ?? '',
            folder: oneOf(SEARCH_FOLDERS, params.in, EMPTY_SEARCH.folder),
            mailbox: params.box ?? '',
            hasFiles: params.files === '1',
        },
        pages: Math.min(Math.max(Math.trunc(Number(params.hits)) || 1, 1), MOST_PAGES),
    }
}

/** Each parameter of a search, with `undefined` for one that the address does not have. */
export function paramsOfSearch({ form, pages }: Search): Record<string, string | undefined> {
    const text = (value: string) => value || undefined
    return {
        q: text(form.q),
        from: text(form.from),
        to: text(form.to),
        subject: text(form.subject),
        body: text(form.body),
        within: text(form.within),
        date: text(form.date),
        in: text(form.folder),
        box: text(form.mailbox),
        files: form.hasFiles ? '1' : undefined,
        hits: pages > 1 ? String(pages) : undefined,
    }
}

export function searchFailure(code: unknown) {
    return code === 'too_many_rows' ? 'Add a word to your search.' : 'The search did not run.'
}
