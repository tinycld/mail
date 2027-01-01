import { describe, expect, test } from 'vitest'
import { authorOf } from './draft-author'

const draft = { sentBy: 'pat' }

describe('authorOf', () => {
    test('an own draft has no author', () => {
        expect(authorOf({ ...draft, writer: { name: 'Pat', deleted: false } }, 'pat')).toBeNull()
    })

    test('a draft of another has the name, also of a removed person', () => {
        expect(authorOf({ ...draft, writer: { name: 'Pat', deleted: false } }, 'me')).toBe(
            'Draft of Pat'
        )
        expect(authorOf({ ...draft, writer: { name: 'Pat', deleted: true } }, 'me')).toBe(
            'Draft of Pat'
        )
    })

    test('only a removed person with no name is "a removed person"', () => {
        expect(authorOf({ ...draft, writer: { name: '', deleted: true } }, 'me')).toBe(
            'Draft of a removed person'
        )
        expect(authorOf({ ...draft, writer: { name: '', deleted: false } }, 'me')).toBeNull()
        expect(authorOf({ ...draft, writer: undefined }, 'me')).toBeNull()
        expect(authorOf({ sentBy: null, writer: undefined }, 'me')).toBeNull()
    })
})
