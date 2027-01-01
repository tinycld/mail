// The messages after an action that did not end: what "Undo" and "Try again" run, and who sees them
import { sessionEnded } from '@tinycld/core/client/lib/errors'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { useMailActionStore } from '../stores/mail-action-store'
import { type Job, keptForNextDb, showFailure, takeKept } from './action-failure'
import { Stopped } from './change-states'
import type { RowChange } from './rows-to-change'

const change = (id: string): RowChange => ({
    id,
    thread: id,
    set: { folder: 'ar' },
    before: { folder: 'in' },
})

const job: Job = { threads: ['a', 'b', 'c'], plan: () => [], verb: 'Moving', done: 'Archived' }

const shown = () => useToastStore.getState().toasts
const titles = () => shown().map(toast => toast.title)

function press(label: string) {
    const toast = shown().find(one => one.action?.label === label)
    if (!toast?.action) throw new Error(`no button ${label} in ${titles().join(' | ')}`)
    toast.action.onPress()
}

// `a` changed; `c` did not; `b` did not either, or is one of `maybe`
const stopped = (maybe: RowChange[] = []) =>
    new Stopped(
        [change('a')],
        3,
        ['b', 'c'],
        undefined,
        maybe,
        maybe.length > 0 ? ['c'] : ['b', 'c']
    )

beforeEach(() => {
    useToastStore.setState({ toasts: [] })
    useMailActionStore.setState({ running: null, kept: [] })
})

describe('showFailure after a stopped action', () => {
    test('Undo takes back the finished part, and takes "Try again" away', () => {
        const run = vi.fn()
        showFailure(stopped(), job, run)
        press('Undo')
        const undo = run.mock.calls[0]?.[0] as Job
        expect(undo.threads).toEqual(['a'])
        expect(undo.verb).toBe('Undoing')
        expect(titles()).toEqual([])
    })

    test('"Try again" runs the rest only, and takes the Undo of before away', () => {
        const run = vi.fn()
        showFailure(stopped(), job, run)
        press('Try again')
        expect(run.mock.calls[0]?.[0]).toMatchObject({
            threads: ['b', 'c'],
            earlier: [change('a')],
        })
        expect(titles()).toEqual([])
    })

    test('Undo stays as long as "Try again"', () => {
        showFailure(stopped(), job, vi.fn())
        const [first, second] = shown()
        expect(first?.duration).toBe(second?.duration)
    })

    test('a part with an unknown outcome is in the counts, the Undo and the retry', () => {
        const run = vi.fn()
        showFailure(stopped([change('b')]), job, run)
        expect(titles()).toContain(
            'The connection was lost. 1 of 3 messages changed, and the conversations of 1 more may have changed. 1 did not change.'
        )
        press('Undo')
        expect((run.mock.calls[0]?.[0] as Job).threads).toEqual(['a', 'b'])
    })

    test('the end of the session shows nothing', () => {
        showFailure(sessionEnded(), job, vi.fn())
        expect(titles()).toEqual([])
    })
})

// The person of a `Db` is the one that it reads for: while an admin acts as another person, that other one
const closedDb = { userId: 'ann', isClosed: true }

const end = (work: () => Promise<RowChange[]>, db = closedDb) =>
    keptForNextDb(db, job, work).catch(() => undefined)

describe('an action that ends after its connection closed', () => {
    test('only the person of that connection gets its messages, one time', async () => {
        await end(() => Promise.reject(stopped()))
        expect(takeKept('bob', vi.fn())).toBe(false)
        expect(titles()).toEqual([])

        await end(() => Promise.reject(stopped()))
        expect(takeKept('ann', vi.fn())).toBe(true)
        expect(titles()).toHaveLength(2)
        expect(takeKept('ann', vi.fn())).toBe(false)
    })

    test('a failure before a write says that nothing changed', async () => {
        await end(() => Promise.reject(new Error('the rows did not load')))
        takeKept('ann', vi.fn())
        expect(titles()).toEqual(['Your mail did not change. Try again.'])
    })

    test('a move whose last part ended gets its Undo', async () => {
        await end(() => Promise.resolve([change('a')]))
        const run = vi.fn()
        takeKept('ann', run)
        expect(titles()).toEqual(['Archived'])
        press('Undo')
        expect((run.mock.calls[0]?.[0] as Job).threads).toEqual(['a'])
    })

    test('two actions that end so are both told', async () => {
        await end(() => Promise.resolve([change('a')]))
        await end(() => Promise.reject(new Error('no')))
        takeKept('ann', vi.fn())
        expect(titles()).toHaveLength(2)
    })

    test('an action on an open connection is not kept', async () => {
        await end(() => Promise.resolve([change('a')]), { userId: 'ann', isClosed: false })
        expect(takeKept('ann', vi.fn())).toBe(false)
    })
})
