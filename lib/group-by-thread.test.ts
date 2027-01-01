import { describe, expect, test } from 'vitest'
import { groupByThread } from './group-by-thread'

const state = (id: string, thread: string | null) => ({ id, thread })

describe('groupByThread', () => {
    test('keeps the first row of each thread, in the order of the rows', () => {
        const rows = [state('a', 't1'), state('b', 't2'), state('c', 't1'), state('d', 't3')]
        expect(groupByThread(rows).map(row => row.id)).toEqual(['a', 'b', 'd'])
    })

    test('keeps one row of a thread that goes over two pages', () => {
        const first = [state('a', 't1'), state('b', 't1')]
        const second = [state('c', 't1'), state('d', 't2')]
        expect(groupByThread([...first, ...second]).map(row => row.id)).toEqual(['a', 'd'])
    })

    test('a thread is unread when a loaded state of the view is not seen', () => {
        const rows = [
            { id: 'a', thread: 't1', seen: true },
            { id: 'b', thread: 't2', seen: true },
            { id: 'c', thread: 't1', seen: false },
        ]
        expect(groupByThread(rows).map(row => row.isUnread)).toEqual([true, false])
    })

    test('refuses a state with no thread, which is a draft', () => {
        const rows = [state('a', null), state('b', 't1'), state('c', '')]
        expect(groupByThread(rows).map(row => row.id)).toEqual(['b'])
    })
})
