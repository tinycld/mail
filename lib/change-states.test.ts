// The parts of a large action, over a collection in memory and a write that the test decides
import { FerrobaseError } from '@ferrobase/client'
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { describe, expect, test, vi } from 'vitest'
import { MOST_STATES_IN_A_WRITE as MOST } from '../shared/write-limits'
import { Busy, changeStates, Refused, Stopped, type Writer } from './change-states'
import type { RowChange, StateRow } from './rows-to-change'

const rowsOf = (threads: Record<string, number>): StateRow[] =>
    Object.entries(threads).flatMap(([thread, count]) =>
        Array.from({ length: count }, (_, n) => ({
            id: `${thread}-${String(n).padStart(5, '0')}`,
            thread,
            mailbox: 'box',
            folder: 'in',
            seen: false,
            received_at: n,
        }))
    )

const read = (rows: StateRow[]): RowChange[] =>
    rows
        .filter(row => !row.seen)
        .map(row => ({
            id: row.id,
            thread: String(row.thread),
            set: { seen: true },
            before: { seen: false },
        }))

const THREE = { a: MOST, b: MOST, c: MOST }

/** `fail` gives the code of the write of this number, from 1; a write with no code stores its rows. */
function setup(
    threads: Record<string, number>,
    fail: (write: number) => string | undefined = () => undefined
) {
    const states = createCollection(
        localOnlyCollectionOptions<StateRow, string>({
            getKey: row => row.id,
            initialData: rowsOf(threads),
        })
    )
    const writes: number[] = []
    const listeners = new Set<() => void>()
    const connection: Writer['connection'] = {
        status: () => 'open',
        onReady: listener => {
            const call = () => listener(false)
            listeners.add(call)
            return () => {
                listeners.delete(call)
            }
        },
    }
    const runs = { mustWait: vi.fn(() => false), start: vi.fn(), end: vi.fn() }
    const progress = vi.fn()
    const write = async (changes: RowChange[]) => {
        writes.push(changes.length)
        const code = fail(writes.length)
        if (code) throw new FerrobaseError(code, 'no')
        states.update(
            changes.map(change => change.id),
            drafts => {
                for (const draft of drafts) draft.seen = true
            }
        )
    }
    const writer = {
        states: states as unknown as Writer['states'],
        connection,
        runs,
        progress,
        write: (_states: Writer['states'], changes: RowChange[]) => write(changes),
    }
    const reconnect = () => {
        for (const listener of listeners) listener()
    }
    const run = () => changeStates(writer, { threads: Object.keys(threads), plan: read })
    return { states, writes, writer, runs, progress, run, connection, reconnect }
}

const stoppedBy = async (run: Promise<unknown>) => {
    const error = await run.then(
        () => undefined,
        (reason: unknown) => reason
    )
    expect(error).toBeInstanceOf(Stopped)
    return error as Stopped
}

describe('changeStates', () => {
    test('a large action writes one part after the other, and says its count', async () => {
        const { run, writes, progress, runs } = setup(THREE)
        expect(await run()).toHaveLength(3 * MOST)
        expect(writes).toEqual([MOST, MOST, MOST])
        expect(progress.mock.calls.map(call => call[0])).toEqual([0, MOST, 2 * MOST, 3 * MOST])
        expect(runs.end).toHaveBeenCalled()
    })

    test.each([
        ['901 rows are two parts', { a: 451, b: 450 }, [451, 450]],
        ['1,800 rows are two full parts', { a: 450, b: 450, c: 450, d: 450 }, [MOST, MOST]],
    ])('%s', async (_, threads, parts) => {
        const { run, writes } = setup(threads)
        expect(await run()).toHaveLength(parts[0] + parts[1])
        expect(writes).toEqual(parts)
    })

    test('one conversation over the bound refuses the action before a write', async () => {
        const { run, writes } = setup({ a: 2, b: MOST + 1 })
        await expect(run()).rejects.toBeInstanceOf(Refused)
        expect(writes).toEqual([])
    })

    test('a refused part changed nothing, and the rest is the parts from it on', async () => {
        const { run, writes } = setup(THREE, write => (write === 2 ? 'rule_denied' : undefined))
        const stopped = await stoppedBy(run())
        expect(stopped.written).toHaveLength(MOST)
        expect(stopped.maybe).toHaveLength(0)
        expect(stopped.total).toBe(3 * MOST)
        expect(stopped.rest).toEqual(['b', 'c'])
        expect(writes).toEqual([MOST, MOST])
    })

    test.each([
        'unknown_outcome',
        'closed',
    ])('a part with the code %s may have changed, and is kept for the undo', async code => {
        const { run } = setup(THREE, write => (write === 2 ? code : undefined))
        const stopped = await stoppedBy(run())
        expect(stopped.written).toHaveLength(MOST)
        expect(stopped.maybe.map(change => change.thread)).toEqual(Array(MOST).fill('b'))
        expect(stopped.rest).toEqual(['b', 'c'])
    })

    test('a small action with an unknown outcome may have changed too', async () => {
        const { run } = setup({ a: 3 }, () => 'unknown_outcome')
        const stopped = await stoppedBy(run())
        expect(stopped.written).toHaveLength(0)
        expect(stopped.maybe).toHaveLength(3)
    })

    test('a small action that the server refused is the error of the server', async () => {
        const { run } = setup({ a: 3 }, () => 'rule_denied')
        await expect(run()).rejects.toMatchObject({ code: 'rule_denied' })
    })

    test('no part starts on a connection that was lost and came back', async () => {
        const made = setup(THREE)
        made.progress.mockImplementation((done: number) => {
            if (done === MOST) made.reconnect()
        })
        const stopped = await stoppedBy(made.run())
        expect(stopped.written).toHaveLength(MOST)
        expect(stopped.maybe).toHaveLength(0)
        expect(made.writes).toEqual([MOST])
    })

    test('a row that a person changed between two parts is left', async () => {
        const made = setup(THREE)
        made.progress.mockImplementation((done: number) => {
            if (done !== MOST) return
            made.states.update('b-00000', draft => {
                draft.seen = true
            })
        })
        expect(await made.run()).toHaveLength(3 * MOST - 1)
        expect(made.writes).toEqual([MOST, MOST - 1, MOST])
    })

    test('a second large action waits before its first write', async () => {
        const { run, runs, writes } = setup(THREE)
        runs.mustWait.mockReturnValueOnce(false).mockReturnValueOnce(true)
        await expect(run()).rejects.toBeInstanceOf(Busy)
        expect(writes).toEqual([])
    })
})
