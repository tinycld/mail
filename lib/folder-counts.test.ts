import { describe, expect, test } from 'vitest'
import { isKept, numbersOf } from './folder-counts'

describe('isKept', () => {
    const known = { key: 'a b', place: '/mail' }

    test('an aggregate of the same folders is kept', () => {
        expect(isKept(known, { key: 'a b', place: '/mail?folder=sent' }, false)).toBe(true)
        expect(isKept(known, { key: 'a c', place: '/mail' }, false)).toBe(false)
        expect(isKept(undefined, known, false)).toBe(false)
    })

    // Not at once: one that fails each time would then be made without end
    test('one that ended with an error is made again at the next choice of the person', () => {
        expect(isKept(known, known, true)).toBe(true)
        expect(isKept(known, { key: 'a b', place: '/mail?folder=sent' }, true)).toBe(false)
    })
})

const groups = [{ folder: 'in', messages: 3 }]

describe('numbersOf', () => {
    test('the number of each folder', () => {
        expect(numbersOf(groups, false).get('in')).toBe(3)
    })

    test('an aggregate that ended with an error gives no number, and not an old one', () => {
        expect(numbersOf(groups, true).size).toBe(0)
    })
})
