import { describe, expect, test } from 'vitest'
import {
    DRAFTS_PAGE,
    isListStopped,
    MOST_DRAFTS,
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

describe('a long list', () => {
    test('a list of threads reads its pages with no end of its own', () => {
        expect(STATES_PAGE).toBe(100)
        expect(wantsPage({ pages: 500, threads: 1 }, { pages: 499, threads: 0 }, true)).toBe(true)
    })

    // Each page is a subscription, and a connection has 100
    test('the drafts stop at 20 pages', () => {
        expect(isListStopped(19, DRAFTS_PAGE, true, MOST_DRAFTS)).toBe(false)
        expect(isListStopped(20, DRAFTS_PAGE, true, MOST_DRAFTS)).toBe(true)
    })
})
