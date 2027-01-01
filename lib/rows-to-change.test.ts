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

    test('All Mail takes the rows of its list: no draft, no junk and no trash', () => {
        expect(ids(moveChanges(rows, 'all', 'trash', boxes))).toEqual(['first', 'last', 'reply'])
        expect(ids(seenChanges(rows, 'all', true, boxes))).toEqual(['first', 'last', 'reply'])
    })

    test('a sent message stays in Sent when its thread is filed from All Mail or Starred', () => {
        for (const view of ['all', 'starred'] as const) {
            for (const special of ['archive', 'junk', 'inbox'] as const) {
                expect(ids(moveChanges(rows, view, special, boxes))).not.toContain('reply')
            }
        }
        expect(ids(moveChanges(rows, 'all', 'archive', boxes))).toEqual(['first', 'last'])
    })

    test('a thread that is wholly in the trash comes back from All Mail', () => {
        const binned = [state('a', 'tr', 1), state('b', 'tr', 2)]
        expect(ids(moveChanges(binned, 'all', 'inbox', boxes))).toEqual(['a', 'b'])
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
        const moved = moveChanges(rows, 'all', 'trash', boxes)
        const now = rows.map(row => (row.folder === 'dr' ? row : { ...row, folder: 'tr' }))
        const back = Object.fromEntries(
            undoChanges(now, moved).map(change => [change.id, change.set.folder])
        )
        expect(back).toEqual({ first: 'in', reply: 'out', last: 'in' })
    })

    test('undo leaves a message that another person moved since', () => {
        const moved = moveChanges(rows, 'inbox', 'archive', boxes)
        const now = [state('first', 'tr', 1), state('last', 'ar', 3)]
        expect(ids(undoChanges(now, moved))).toEqual(['last'])
    })
})
