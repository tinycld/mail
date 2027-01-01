import { FerrobaseError } from '@ferrobase/client'
import { describe, expect, test } from 'vitest'
import { isListFull, STATES_PAGE, wantsPage } from './list-step'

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
        expect(wantsPage({ pages: 500, threads: 19 }, start, true)).toBe(true)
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

    test('a page and its one row more are at most the 100 values of an inArray', () => {
        expect(STATES_PAGE + 1).toBeLessThanOrEqual(100)
    })
})

describe('isListFull', () => {
    const refused = (code: 'too_many_subscriptions' | 'not_ready') => ({
        error: { cause: new FerrobaseError(code, code) },
        failureReason: null,
        sources: [],
    })
    const fine = { error: null, failureReason: null, sources: [] }

    test('a refused subscription of the list, or of a list that it reads', () => {
        expect(isListFull(refused('too_many_subscriptions'))).toBe(true)
        const below = { ...fine, sources: [fine, refused('too_many_subscriptions')] }
        expect(isListFull(below)).toBe(true)
    })

    // The shape of a real client when the server ends a live subscription: `tests/mail-list-full.spec.ts`
    test('a subscription that the server ended after its rows', () => {
        const ended = { ...fine, failureReason: refused('too_many_subscriptions').error }
        expect(isListFull({ ...fine, sources: [ended] })).toBe(true)
    })

    test('no error, and another error, are not the end of a list', () => {
        expect(isListFull(undefined)).toBe(false)
        expect(isListFull(fine)).toBe(false)
        expect(isListFull(refused('not_ready'))).toBe(false)
    })
})
