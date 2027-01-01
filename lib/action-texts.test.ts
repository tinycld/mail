import { describe, expect, test } from 'vitest'
import { partialText, progressText } from './action-texts'

describe('the texts of a large action', () => {
    test('progress has both counts', () => {
        expect(progressText('Moving', 900, 2700)).toBe('Moving 900 of 2,700')
    })

    test('a failure in the middle says what changed and what did not', () => {
        expect(partialText(900, 2700)).toBe('900 of 2,700 messages changed. 1,800 did not change.')
    })

    test('a failure of the first part changed nothing', () => {
        expect(partialText(0, 2700)).toBe('Your mail did not change. Try again.')
    })
})
