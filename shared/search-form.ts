// The form of the search on the mail screen, and what the server is asked for it. A "part" is one live search: Ferrobase
// searches one set of fields in one search, so "From ann and Body plan" is two parts, which the screen joins.
import { z } from 'zod'

// As core sets it: Zod else tries `Function` when a schema is made, which the policy of a web page refuses and reports
z.config({ jitless: true })

export const WITHIN = ['', '1d', '3d', '1w', '2w', '1m', '2m', '6m', '1y'] as const
export const SEARCH_FOLDERS = [
    '',
    'inbox',
    'starred',
    'sent',
    'drafts',
    'archive',
    'junk',
    'trash',
] as const

/** The fields of the search index of `mailproto/messages`. */
export const INDEX_FIELDS = [
    'subject',
    'from_address',
    'from_name',
    'to_text',
    'body_text',
    'attachment_text',
] as const
export type IndexField = (typeof INDEX_FIELDS)[number]

const DAYS: Record<(typeof WITHIN)[number], number> = {
    '': 0,
    '1d': 1,
    '3d': 3,
    '1w': 7,
    '2w': 14,
    '1m': 30,
    '2m': 60,
    '6m': 180,
    '1y': 365,
}

// The same two limits as a search of Ferrobase
const MAX_TERMS = 16
const MAX_BYTES = 256
const MAX_PARTS = 2

// A mark is a part of its letter: an accent can come as a character of its own
const TERM = /[\p{L}\p{M}\p{N}]+/gu

const encoder = new TextEncoder()
const bytesOf = (text: string) => encoder.encode(text).length

function cutToBytes(word: string) {
    let cut = ''
    for (const character of word) {
        if (bytesOf(cut + character) > MAX_BYTES) break
        cut += character
    }
    return cut
}

/**
 * The terms of a typed text: each run of letters and digits, at most 16 and 256 bytes. No sign stays, because with an `@`
 * in a term the server looks for its words side by side.
 */
export function searchTerms(typed: string): string[] {
    const terms: string[] = []
    for (const word of (typed.match(TERM) ?? []).slice(0, MAX_TERMS)) {
        const term = cutToBytes(word)
        if (bytesOf([...terms, term].join(' ')) > MAX_BYTES) break
        terms.push(term)
    }
    return terms
}

/** The text fields of the form, in the order of the screen, with the fields of the index that each one searches. */
const TEXTS = [
    { name: 'q', label: 'the search box', fields: undefined },
    { name: 'from', label: 'From', fields: ['from_address', 'from_name'] },
    { name: 'to', label: 'To', fields: ['to_text'] },
    { name: 'subject', label: 'Subject', fields: ['subject'] },
    { name: 'body', label: 'Body', fields: ['body_text'] },
] as const

const calendarDate = (text: string): Date | null => {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
    if (!parts) return null
    const [year, month, day] = [Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])]
    const date = new Date(year, month, day)
    // 30 February is a day of March for `Date`
    return date.getMonth() === month && date.getDate() === day ? date : null
}

export const searchFormSchema = z
    .object({
        q: z.string(),
        from: z.string(),
        to: z.string(),
        subject: z.string(),
        body: z.string(),
        within: z.enum(WITHIN),
        date: z.string().trim(),
        folder: z.enum(SEARCH_FOLDERS),
        mailbox: z.string(),
        hasFiles: z.boolean(),
    })
    .superRefine((values, context) => {
        const issue = (path: string, message: string) =>
            context.addIssue({ code: 'custom', path: [path], message })
        const used = TEXTS.filter(({ name }) => searchTerms(values[name]).length > 0)
        for (const { name } of TEXTS) {
            // The box shows a hint for signs alone: a person is still typing there
            if (name !== 'q' && values[name].trim() && searchTerms(values[name]).length === 0) {
                issue(name, 'Enter letters or numbers')
            }
        }
        const third = used[MAX_PARTS]
        if (third) {
            issue(
                used[0]?.name === 'q' ? 'q' : third.name,
                'Use at most 2 of the search box, From, To, Subject and Body'
            )
        }
        if (values.within && values.date && !calendarDate(values.date)) {
            issue('date', 'Enter a date as YYYY-MM-DD')
        }
    })

export type SearchForm = z.infer<typeof searchFormSchema>

export const EMPTY_SEARCH: SearchForm = {
    q: '',
    from: '',
    to: '',
    subject: '',
    body: '',
    within: '',
    date: '',
    folder: '',
    mailbox: '',
    hasFiles: false,
}

/** True when the person asks for anything. A date with no range asks for nothing. */
export const isSearchOn = (form: SearchForm) =>
    TEXTS.some(({ name }) => form[name].trim() !== '') ||
    Boolean(form.within || form.folder || form.mailbox || form.hasFiles)

export interface SearchWhere {
    mailbox?: string
    /** The first and the last millisecond of `received_at`. */
    after?: number
    before?: number
    hasFiles?: boolean
}

export interface SearchPart {
    /** What the screen calls the input of this part. */
    label: string
    /** Empty: nothing is sent. */
    text: string
    /** The last term of `text` is the start of a word. */
    prefix: boolean
    /** Left out: every field of the index. */
    fields?: IndexField[]
    /** A last term of one letter, which the device reads over the hits (G200). */
    letter?: string
    where: SearchWhere
}

function whereOf(form: SearchForm, today: Date): SearchWhere {
    const where: SearchWhere = {}
    if (form.mailbox) where.mailbox = form.mailbox
    if (form.hasFiles) where.hasFiles = true
    if (!form.within) return where
    const day = calendarDate(form.date) ?? today
    const from = (days: number, ...time: [number, number, number, number]) => {
        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)
        at.setHours(...time)
        return at.getTime()
    }
    where.after = from(-DAYS[form.within], 0, 0, 0, 0)
    where.before = from(DAYS[form.within], 23, 59, 59, 999)
    return where
}

export interface FilterPlan {
    where: SearchWhere
    folder: SearchForm['folder']
}

/**
 * What to list for a form with filters and no text, or null. Such a list needs no search index: a live query reads it.
 * A text with signs only is a text, so that the screen says what is wrong with it.
 */
export function filterPlan(form: SearchForm, today: Date = new Date()): FilterPlan | null {
    const parsed = searchFormSchema.safeParse(form)
    if (!parsed.success || !isSearchOn(parsed.data)) return null
    if (TEXTS.some(({ name }) => parsed.data[name].trim())) return null
    return { where: whereOf(parsed.data, today), folder: parsed.data.folder }
}

const lettersOf = (word: string) => [...word.normalize('NFD').replace(/\p{M}/gu, '')].length

/**
 * Interim for G200, which is the only place that knows it: Ferrobase takes a last term of one letter as a whole word. So
 * that letter is not sent, and `hasWordStarting` reads it on the device. It goes at the pin that has the fix
 */
function cutLastLetter(terms: string[]) {
    const last = terms.at(-1) ?? ''
    if (lettersOf(last) !== 1) return { text: terms.join(' '), prefix: true }
    // The person ended the words before the letter, so each one is a whole word
    return { text: terms.slice(0, -1).join(' '), prefix: false, letter: last }
}

/**
 * The parts of a search, or none: for a form that the schema refuses, and for one with no letter and no number in any
 * text. `today` is the middle of a date range with no date.
 */
export function searchPlan(form: SearchForm, today: Date = new Date()): SearchPart[] {
    const parsed = searchFormSchema.safeParse(form)
    if (!parsed.success) return []
    const where = whereOf(parsed.data, today)
    return TEXTS.flatMap(({ name, label, fields }) => {
        const terms = searchTerms(parsed.data[name])
        if (terms.length === 0) return []
        return [{ label, ...cutLastLetter(terms), ...(fields && { fields: [...fields] }), where }]
    })
}

const wordsOf = (text: string): string[] =>
    text
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []

/** True when a word of one of the fields starts with `start`, as the server reads words. Part of G200. */
export function hasWordStarting(
    row: Partial<Record<IndexField, string | null>>,
    start: string,
    fields: readonly IndexField[] = INDEX_FIELDS
) {
    const [prefix = ''] = wordsOf(start)
    return fields.some(field => wordsOf(row[field] ?? '').some(word => word.startsWith(prefix)))
}
