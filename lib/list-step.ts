// How the lists of mail read their rows in pages.

/** 95, and not 100: ten pages are then exactly the most rows of a list. */
export const STATES_PAGE = 95

/** G156: a draft row comes with its text, which can have some MiB, so a page of drafts is small. */
export const DRAFTS_PAGE = 10

/** G194: a live query reads at most 1,000 rows in one window, so a list stops before that. */
export const MOST_ROWS = 950

/** A step that adds fewer new threads than this reads the next page: one thread can fill pages with its messages. */
export const FEW_THREADS = 20
const PAGES_IN_A_STEP = 3

export interface Loaded {
    pages: number
    threads: number
}

/** 20 pages: each page of a list is a subscription, and a connection has 100 of them. */
export const MOST_DRAFTS = 20 * DRAFTS_PAGE

const hasRoom = (pages: number, pageSize: number, most = MOST_ROWS) => pages * pageSize < most

/** True when the list has older rows that it does not read. */
export const isListStopped = (pages: number, pageSize: number, hasNext: boolean, most?: number) =>
    hasNext && !hasRoom(pages, pageSize, most)

/** True when the step that started at `start` reads one more page. */
export const wantsPage = (
    now: Loaded,
    start: Loaded,
    hasNext: boolean,
    pageSize = STATES_PAGE,
    most?: number
) =>
    hasNext &&
    hasRoom(now.pages, pageSize, most) &&
    now.pages - start.pages < PAGES_IN_A_STEP &&
    now.threads - start.threads < FEW_THREADS
