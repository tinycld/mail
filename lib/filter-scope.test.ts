import { describe, expect, test } from 'vitest'
import { filterScope } from './filter-scope'

const box = (n: number) => ({ id: `box${n}`, folders: { trash: `trash${n}` } })
const many = Array.from({ length: 101 }, (_, n) => box(n))

describe('filterScope', () => {
    test('the mailboxes of the person, and their folders of the kind', () => {
        expect(filterScope([box(1), box(2)], 'trash')).toEqual({
            mailboxes: ['box1', 'box2'],
            folders: ['trash1', 'trash2'],
            isCut: false,
        })
    })

    test('one chosen mailbox', () => {
        expect(filterScope(many, 'trash', 'box100')).toEqual({
            mailboxes: ['box100'],
            folders: ['trash100'],
            isCut: false,
        })
    })

    test('no more than 100 mailboxes, as a view of the list', () => {
        const scope = filterScope(many, 'trash')
        expect(scope.mailboxes).toHaveLength(100)
        expect(scope.folders).toHaveLength(100)
        expect(scope.isCut).toBe(true)
    })

    test('a list with no id names one, so that the query reads no row', () => {
        expect(filterScope([], '')).toEqual({ mailboxes: [''], folders: [''], isCut: false })
    })
})
