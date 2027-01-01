import { describe, expect, test } from 'vitest'
import { MOST_STATES_IN_A_WRITE as MOST } from '../shared/write-limits'
import { writeRefusal } from './write-refusal'

const changes = (count: number, thread: string) => Array.from({ length: count }, () => ({ thread }))

const shown = MOST.toLocaleString('en-US')

describe('a write over the bound', () => {
    test('a write at the bound is not refused', () => {
        expect(writeRefusal(changes(MOST, 'a'), 1)).toBeNull()
    })

    test('many conversations: the person can select fewer', () => {
        const many = [...changes(MOST, 'a'), ...changes(1, 'b')]
        expect(writeRefusal(many, 2)).toBe(
            `Nothing changed. One step changes at most ${shown} messages. Select fewer conversations.`
        )
    })

    test('one conversation: a selection cannot be smaller', () => {
        expect(writeRefusal(changes(MOST + 1, 'a'), 1)).toBe(
            `Nothing changed. This conversation has more than ${shown} messages, which is too many to change.`
        )
    })

    test('one conversation of a selection is over the bound alone', () => {
        const many = [...changes(1, 'b'), ...changes(MOST + 1, 'a')]
        expect(writeRefusal(many, 2)).toBe(
            `Nothing changed. A selected conversation has more than ${shown} messages, which is too many to change. Take it out of the selection.`
        )
    })
})
