import { describe, expect, test } from 'vitest'
import {
    DRAFTS_PAGE,
    isListStopped,
    MOST_DRAFTS,
    MOST_ROWS,
    STATES_PAGE,
    wantsPage,
} from './list-step'

const start = { pages: 0, threads: 0 }

describe('wantsPage', () => {
    test('a page with few threads gets the next one', () => {
        expect(wantsPage({ pages: 1, threads: 12 }, start, true)).toBe(true)
    })

    test('a step with 20 new threads is done', () => {
        expect(wantsPage({ pages: 1, threads: 20 }, start, true)).toBe(false)
        const later = { pages: 2, threads: 50 }
        expect(wantsPage({ pages: 3, threads: 69 }, later, true)).toBe(true)
        expect(wantsPage({ pages: 3, threads: 70 }, later, true)).toBe(false)
    })

    test('with fewer than 20 threads the pages load by themselves (ruling 326)', () => {
        expect(wantsPage({ pages: 3, threads: 1 }, start, true)).toBe(true)
        expect(wantsPage({ pages: 9, threads: 19 }, start, true)).toBe(true)
        expect(wantsPage({ pages: 10, threads: 19 }, start, true)).toBe(false)
        expect(wantsPage({ pages: 4, threads: 1 }, start, false)).toBe(false)
    })

    test('from 20 threads on, a step has at most 3 pages', () => {
        const later = { pages: 1, threads: 25 }
        expect(wantsPage({ pages: 3, threads: 26 }, later, true)).toBe(true)
        expect(wantsPage({ pages: 4, threads: 26 }, later, true)).toBe(false)
    })

    test('the end of the list ends the step', () => {
        expect(wantsPage({ pages: 1, threads: 1 }, start, false)).toBe(false)
    })
})

describe('the stop of the list (G194)', () => {
    const last = MOST_ROWS / STATES_PAGE

    test('the list stops at 950 rows', () => {
        expect(MOST_ROWS).toBe(950)
        expect(last).toBe(10)
        expect(isListStopped(last - 1, STATES_PAGE, true)).toBe(false)
        expect(isListStopped(last, STATES_PAGE, true)).toBe(true)
        expect(wantsPage({ pages: last, threads: 1 }, { pages: last - 1, threads: 0 }, true)).toBe(
            false
        )
    })

    test('a list that ends before that did not stop', () => {
        expect(isListStopped(last, STATES_PAGE, false)).toBe(false)
    })

    // Each page is a subscription, and a connection has 100
    test('the drafts stop at 20 pages', () => {
        expect(isListStopped(19, DRAFTS_PAGE, true, MOST_DRAFTS)).toBe(false)
        expect(isListStopped(20, DRAFTS_PAGE, true, MOST_DRAFTS)).toBe(true)
    })
})
