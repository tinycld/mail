import { describe, expect, test } from 'vitest'
import { numbersOf } from './folder-counts'

const groups = [{ folder: 'in', messages: 3 }]

describe('numbersOf', () => {
    test('the number of each folder', () => {
        expect(numbersOf(groups, false).get('in')).toBe(3)
    })

    test('an aggregate that ended with an error gives no number, and not an old one', () => {
        expect(numbersOf(groups, true).size).toBe(0)
    })
})
