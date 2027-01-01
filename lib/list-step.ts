// How the lists of mail read their rows in pages.
import { FerrobaseError } from '@ferrobase/client'

/**
 * Not 100: a page asks for one row more than its size, and each join reads the rows of those threads with one `inArray`.
 * For `threads`, joined by its id, the client makes a set of keys with no limit. For `thread_states`, joined by `thread`,
 * it is a filter, which takes at most 100 values: at 100 the first load fails.
 */
export const STATES_PAGE = 99

/** G156: a draft row comes with its text, which can have some MiB, so a page of drafts is small. */
export const DRAFTS_PAGE = 10

// A list with fewer threads than this reads its pages by itself, and so does a step that added fewer: one thread can
// fill pages with its messages (ruling 326)
const FEW_THREADS = 20
const PAGES_IN_A_STEP = 3

export interface Loaded {
    pages: number
    threads: number
}

/** The part of the health of a live query that tells why a page did not come. */
interface Health {
    /** A first load or a next page that the server refused. */
    error: { cause?: unknown } | null
    /** A subscription that the server ended after its first rows, such as at a new connect. */
    failureReason: object | null
    sources: readonly Health[]
}

/**
 * True when the server takes no more subscription for this list: a first load or a later page of it was refused. A list
 * holds one for about each 1,000 of its rows, so this is the real end of a list: at about 90,000 rows, or before when
 * other views hold subscriptions. Only the error of the list itself counts: a collection that it reads shows its errors
 * to each of its lists.
 */
export function isListFull(health: Health | undefined): boolean {
    const cause = health?.error?.cause
    return cause instanceof FerrobaseError && cause.code === 'too_many_subscriptions'
}

/**
 * True when the server ended a subscription of a collection that the list reads. The client does not tell whether it was
 * one of this list, so the list can miss new mail, or not.
 */
export function isMaybeStale(health: Health | undefined): boolean {
    if (!health) return false
    return health.failureReason !== null || health.sources.some(isMaybeStale)
}

/** True when the step that started at `start` reads one more page. The limit of pages counts from 20 threads on. */
export const wantsPage = (now: Loaded, start: Loaded, hasNext: boolean) =>
    hasNext &&
    (now.threads < FEW_THREADS ||
        (now.pages - start.pages < PAGES_IN_A_STEP && now.threads - start.threads < FEW_THREADS))
