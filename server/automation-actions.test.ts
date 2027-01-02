// The write of an action, over a `tx` in memory: a server test cannot run a step of a rule a second time.
import { expect, test } from 'vitest'
import { changeState } from './automation-actions'

type Row = Record<string, unknown>

function fakeTx(state: Row | null) {
    const updates: Row[] = []
    const tx = {
        async find(collection: string, { where }: { where: Record<string, { _eq: unknown }> }) {
            if (collection === 'mailproto/states') {
                return state !== null && where.message?._eq === state.message ? [{ ...state }] : []
            }
            return [{ id: `folder-${String(where.special?._eq)}` }]
        },
        async update(_collection: string, _id: string, set: Row) {
            updates.push(set)
            Object.assign(state ?? {}, set)
            return { _version: updates.length + 1 }
        },
    }
    return { tx: tx as unknown as Parameters<typeof changeState>[0], updates }
}

const inInbox = () => ({
    id: 's1',
    message: 'm1',
    mailbox: 'b1',
    folder: 'folder-inbox',
    seen: false,
    flagged: false,
})

test.each([
    [{ folder: 'archive' }, { folder: 'folder-archive' }],
    [{ seen: true }, { seen: true }],
    [{ flagged: true }, { flagged: true }],
] as const)('a second run of %j writes nothing', async (change, written) => {
    const { tx, updates } = fakeTx(inInbox())

    const first = { result: 'changed', state: 's1', mailbox: 'b1', version: 2 }
    expect(await changeState(tx, 'm1', change)).toEqual(first)
    expect(await changeState(tx, 'm1', change)).toEqual({ result: 'same' })

    expect(updates).toEqual([written])
})

test('a move to the folder of the message writes nothing', async () => {
    const { tx, updates } = fakeTx(inInbox())

    expect(await changeState(tx, 'm1', { folder: 'inbox' })).toEqual({ result: 'same' })

    expect(updates).toEqual([])
})

test('a message that the author does not see is gone', async () => {
    const { tx, updates } = fakeTx(null)

    expect(await changeState(tx, 'm1', { seen: true })).toEqual({ result: 'gone' })

    expect(updates).toEqual([])
})
