import { describe, expect, test } from 'vitest'
import { HEAD, isOnScreen, mergeOnScreen } from './on-screen'

// A window of 600 points at 1000 in the content
const screen = { top: 1000, height: 600 }
const card = (y: number, height = 200) => isOnScreen({ y, height }, screen)

describe('isOnScreen', () => {
    test('a card with its head in the window', () => {
        expect(card(1000)).toBe(true)
        expect(card(1600 - HEAD)).toBe(true)
    })

    test('not a card of which less than its head shows at the bottom', () => {
        expect(card(1600 - HEAD + 2)).toBe(false)
        expect(card(1700)).toBe(false)
    })

    test('not a card whose head is above the window and that covers less than half of it', () => {
        expect(card(900, 399)).toBe(false)
        expect(card(500)).toBe(false)
    })

    test('a tall card that covers half of the window, wherever its head is', () => {
        expect(card(0, 5000)).toBe(true)
        expect(card(900, 400)).toBe(true)
        expect(card(1300, 5000)).toBe(true)
    })

    test('a card shorter than a head that is wholly in the window', () => {
        expect(card(1560, 40)).toBe(true)
        expect(card(1590, 40)).toBe(false)
    })

    // A scroll position can have a part of a point
    test('a card at the top edge within one point', () => {
        expect(card(999.5)).toBe(true)
    })
})

// A look ends early at a card that went away
describe('mergeOnScreen', () => {
    const before = new Set(['kept', 'left', 'gone', 'scrolled-away'])
    const merged = mergeOnScreen(before, {
        visible: ['new'],
        measured: new Set(['new', 'left']),
        isStillOn: id => id !== 'gone' && id !== 'scrolled-away',
    })

    test('takes what the look measured', () => {
        expect(merged).toContain('new')
        expect(merged).not.toContain('left')
    })

    test('keeps what the earlier look knew of the cards that this one did not reach', () => {
        expect(merged).toContain('kept')
        expect(merged).not.toContain('gone')
    })

    // A card in this list counts its time to be read
    test('drops a card that the screen left, also when this look did not reach it', () => {
        expect(merged).not.toContain('scrolled-away')
    })
})
