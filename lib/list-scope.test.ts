import { describe, expect, test } from 'vitest'
import { MOST_IN_LIST, scopeOf } from './list-scope'

const boxes = (count: number) =>
    Array.from({ length: count }, (_, n) => ({
        id: `box${n}`,
        folders: { inbox: `in${n}`, junk: `junk${n}`, trash: `trash${n}`, drafts: `drafts${n}` },
    }))

const view = (count: number, folder: 'inbox' | 'all') => ({
    mailboxes: boxes(count).map(box => box.id),
    folder,
    isUnreadOnly: false,
})

describe('scopeOf', () => {
    test('a list reads at most 100 mailboxes, and says that it left some out', () => {
        const most = scopeOf(view(MOST_IN_LIST, 'inbox'), boxes(MOST_IN_LIST))
        expect(most).toMatchObject({ isCut: false, mailboxes: null })
        const more = scopeOf(view(101, 'inbox'), boxes(101))
        expect(more.isCut).toBe(true)
        expect(more.folders).toHaveLength(100)
        expect(more.folders).not.toContain('in100')
    })

    test('All Mail leaves out each junk, trash and drafts folder, in lists of at most 100', () => {
        const scope = scopeOf(view(40, 'all'), boxes(40))
        expect(scope.except.map(part => part.length)).toEqual([100, 20])
        expect(scope.except.flat()).toContain('drafts39')
    })

    test('no folder gives a value that matches no row', () => {
        expect(scopeOf(view(0, 'inbox'), []).folders).toEqual([''])
        expect(scopeOf(view(0, 'all'), []).except).toEqual([['']])
    })
})
