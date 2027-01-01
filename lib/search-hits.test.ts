import { describe, expect, test } from 'vitest'
import { EMPTY_SEARCH } from '../shared/search-form'
import {
    folderLabel,
    inFolder,
    joinParts,
    paramsOfSearch,
    searchFailure,
    searchNote,
    searchOfParams,
    snippetOf,
} from './search-hits'

const row = (id: string, at: number, more: Record<string, string> = {}) => ({
    id,
    received_at: at,
    ...more,
})
const rows = [row('a', 1), row('b', 3), row('c', 2)]
const part = { label: 'Subject', text: 'x', prefix: true, where: {} }

describe('joinParts', () => {
    test('one part gives its rows, newest first', () => {
        const joined = joinParts([{ part, rows }], 10)
        expect(joined.hits.map(hit => hit.id)).toEqual(['b', 'c', 'a'])
        expect(joined.isFull).toBe(false)
    })

    test('two parts give the rows of both', () => {
        const joined = joinParts(
            [
                { part, rows },
                { part, rows: [row('c', 2), row('a', 1), row('z', 9)] },
            ],
            10
        )
        expect(joined.hits.map(hit => hit.id)).toEqual(['c', 'a'])
    })

    test('one full window makes the result a window', () => {
        expect(
            joinParts(
                [
                    { part, rows },
                    { part, rows: [] },
                ],
                3
            ).isFull
        ).toBe(true)
    })

    test('a one-letter term is read over the hits, also of a part that sends nothing', () => {
        const found = [
            row('a', 1, { subject: 'plan', body_text: 'jam' }),
            row('b', 2, { subject: 'plan', body_text: 'tea' }),
        ]
        const joined = joinParts(
            [
                { part, rows: found },
                { part: { ...part, text: '', letter: 'j', fields: ['body_text'] } },
            ],
            10
        )
        expect(joined.hits.map(hit => hit.id)).toEqual(['a'])
    })
})

describe('inFolder', () => {
    const states = new Map([
        ['a', { folder: 'f-in', flagged: false }],
        ['b', { folder: 'f-bin', flagged: true }],
    ])
    const specialOf = new Map([
        ['f-in', 'inbox' as const],
        ['f-bin', 'trash' as const],
    ])
    const ids = (folder: 'inbox' | 'trash' | 'starred' | '') =>
        inFolder(rows, folder, states, specialOf).map(hit => hit.id)

    test('with no folder, each hit stays, also one of the trash and one with no state', () => {
        expect(ids('')).toEqual(['a', 'b', 'c'])
    })

    test('keeps the hits of the folder', () => {
        expect(ids('inbox')).toEqual(['a'])
        expect(ids('trash')).toEqual(['b'])
        expect(ids('starred')).toEqual(['b'])
    })
})

describe('searchNote', () => {
    const note = { count: 10, limit: 10, isFull: true, isNarrowed: false, labels: ['From'] }

    test('says nothing of a search that has every match', () => {
        expect(searchNote({ ...note, count: 2, isFull: false })).toBeNull()
    })

    test('a full window says what was searched', () => {
        expect(searchNote(note)).toBe('These are the newest 10 hits. Older mail can match.')
    })

    test('no match in a full window is not "no mail"', () => {
        expect(searchNote({ ...note, count: 0, isNarrowed: true })).toBe(
            'No match in the newest 10 hits. Older mail can match.'
        )
    })

    test('a filter on the device counts inside the window', () => {
        expect(searchNote({ ...note, count: 3, isNarrowed: true })).toBe(
            '3 in the newest 10 hits. Older mail can match.'
        )
    })

    test('two parts name both windows', () => {
        expect(searchNote({ ...note, count: 1, isNarrowed: true, labels: ['From', 'Body'] })).toBe(
            '1 in the newest 10 hits of From and of Body. Older mail can match.'
        )
    })

    test('a search that shows no more hits asks for a word', () => {
        expect(searchNote({ ...note, limit: 50, isLast: true })).toBe(
            'These are the newest 50 hits. Older mail can match. Add a word.'
        )
    })

    test('a list with no word asks for a date, which finds older mail', () => {
        expect(searchNote({ ...note, limit: 50, isLast: true, isListed: true })).toBe(
            'These are the newest 50 messages. Older mail can match. Set a date to find older mail.'
        )
    })
})

describe('folderLabel', () => {
    test('names each folder but the inbox', () => {
        expect(folderLabel({ special: 'junk', name: 'Junk' })).toBe('Spam')
        expect(folderLabel({ special: 'inbox', name: 'INBOX' })).toBeNull()
        expect(folderLabel({ special: null, name: 'Receipts' })).toBe('Receipts')
        expect(folderLabel(undefined)).toBeNull()
    })
})

describe('snippetOf', () => {
    test('the odd pieces of a snippet are hits', () => {
        const hit = { id: 'a', snippet: 'start', _snippets: { body_text: ['the ', 'plan', ' …'] } }
        expect(snippetOf(hit).map(piece => [piece.text, piece.isHit])).toEqual([
            ['the ', false],
            ['plan', true],
            [' …', false],
        ])
    })

    test('a match in an attachment shows the text of the attachment', () => {
        const hit = {
            id: 'a',
            _snippets: { body_text: ['no match'], attachment_text: ['', 'plan', ' b'] },
        }
        expect(snippetOf(hit).map(piece => piece.text)).toEqual(['', 'plan', ' b'])
    })

    test('with no hit in a text, the start of the message', () => {
        const hit = { id: 'a', snippet: 'start', _snippets: { body_text: ['other'] } }
        expect(snippetOf(hit)).toEqual([{ key: '0', text: 'start', isHit: false }])
    })

    test('markup stays text', () => {
        const hit = { id: 'a', _snippets: { body_text: ['<b>', 'x', '</b>'] } }
        expect(snippetOf(hit)[0]?.text).toBe('<b>')
    })
})

describe('the address of a search', () => {
    test('a search comes back from its address', () => {
        const search = {
            form: {
                ...EMPTY_SEARCH,
                q: 'plan b',
                from: 'ann',
                within: '1w' as const,
                date: '2026-03-10',
                folder: 'junk' as const,
                mailbox: 'box1',
                hasFiles: true,
            },
            pages: 3,
        }
        const params = paramsOfSearch(search)
        expect(params).toMatchObject({ q: 'plan b', in: 'junk', box: 'box1', files: '1' })
        expect(searchOfParams(params as Record<string, string>)).toEqual(search)
    })

    test('no search leaves each of its parameters out', () => {
        const params = paramsOfSearch({ form: EMPTY_SEARCH, pages: 1 })
        expect(Object.values(params).every(value => value === undefined)).toBe(true)
    })

    test('a wrong value of an address is left out', () => {
        const search = searchOfParams({ q: 'x', within: '9y', in: 'nowhere', hits: '999' })
        expect(search).toEqual({ form: { ...EMPTY_SEARCH, q: 'x' }, pages: 5 })
    })
})

describe('searchFailure', () => {
    test('a search that reads too much asks for one more word', () => {
        expect(searchFailure('too_many_rows')).toBe('Add a word to your search.')
    })

    test('each other failure has a text of ours', () => {
        expect(searchFailure('invalid_search')).toBe('The search did not run.')
        expect(searchFailure(undefined)).toBe('The search did not run.')
    })
})
