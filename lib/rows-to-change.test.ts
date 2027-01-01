import { describe, expect, test } from 'vitest'
import { moveChanges, seenChanges, starChanges, undoChanges } from './rows-to-change'

const boxes = [
    {
        id: 'box',
        folders: {
            inbox: 'in',
            sent: 'out',
            drafts: 'dr',
            archive: 'ar',
            junk: 'ju',
            trash: 'tr',
        },
    },
]

const state = (id: string, folder: string, receivedAt: number, more = {}) => ({
    id,
    thread: 'thread',
    mailbox: 'box',
    folder,
    seen: false,
    flagged: false,
    received_at: receivedAt,
    ...more,
})

const rows = [
    state('first', 'in', 1),
    state('reply', 'out', 2, { flagged: true }),
    state('last', 'in', 3),
    state('binned', 'tr', 4),
    state('draft', 'dr', 5, { thread: null }),
]

const ids = (changes: { id: string }[]) => changes.map(change => change.id).sort()

describe('the rows of an action', () => {
    test('a move takes the rows of the open folder only', () => {
        const changes = moveChanges(rows, 'inbox', 'archive', boxes)
        expect(ids(changes)).toEqual(['first', 'last'])
        expect(changes[0]?.set).toEqual({ folder: 'ar' })
    })

    test('All Mail takes each row that is not a draft, and skips a row that is there', () => {
        expect(ids(moveChanges(rows, 'all', 'trash', boxes))).toEqual(['first', 'last', 'reply'])
    })

    test('Starred takes the rows of its list: no junk and no trash', () => {
        expect(ids(seenChanges(rows, 'starred', true, boxes))).toEqual(['first', 'last', 'reply'])
    })

    test('a row that has the value already is not written', () => {
        expect(seenChanges(rows, 'inbox', false, boxes)).toEqual([])
    })

    test('a star marks the last message of the open folder', () => {
        expect(ids(starChanges(rows, 'inbox', true, boxes))).toEqual(['last'])
    })

    test('no star is added to a thread that the folder shows as starred', () => {
        expect(starChanges(rows, 'sent', true, boxes)).toEqual([])
    })

    test('to take the star off clears each marked row of the thread', () => {
        // The mark of the list counts each folder, so a mark that stays would keep the star lit
        expect(ids(starChanges(rows, 'inbox', false, boxes))).toEqual(['reply'])
    })

    test('undo puts each message back into the folder that it came from', () => {
        const moved = moveChanges(rows, 'all', 'archive', boxes)
        const now = rows.map(row => (row.folder === 'dr' ? row : { ...row, folder: 'ar' }))
        const back = Object.fromEntries(
            undoChanges(now, moved).map(change => [change.id, change.set.folder])
        )
        expect(back).toEqual({ first: 'in', reply: 'out', last: 'in', binned: 'tr' })
    })

    test('undo leaves a message that another person moved since', () => {
        const moved = moveChanges(rows, 'inbox', 'archive', boxes)
        const now = [state('first', 'tr', 1), state('last', 'ar', 3)]
        expect(ids(undoChanges(now, moved))).toEqual(['last'])
    })
})
