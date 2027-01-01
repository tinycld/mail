import { describe, expect, test } from 'vitest'
import { viewFromParams, viewParams } from './thread-view'

const one = { own: 'me', all: ['me'] }
const two = { own: 'me', all: ['me', 'sales'] }

describe('viewFromParams', () => {
    test('no address is the own inbox with one mailbox', () => {
        expect(viewFromParams({}, one)).toEqual({
            mailboxes: ['me'],
            folder: 'inbox',
            isUnreadOnly: false,
            isAllInboxes: false,
            isGone: false,
        })
    })

    test('no address is All Inboxes with two mailboxes', () => {
        expect(viewFromParams({}, two)).toEqual({
            mailboxes: ['me', 'sales'],
            folder: 'inbox',
            isUnreadOnly: false,
            isAllInboxes: true,
            isGone: false,
        })
    })

    test('a mailbox and a folder give that folder, and "spam" is the junk folder', () => {
        expect(viewFromParams({ mailbox: 'sales', folder: 'spam', unread: '1' }, two)).toEqual({
            mailboxes: ['sales'],
            folder: 'junk',
            isUnreadOnly: true,
            isAllInboxes: false,
            isGone: false,
        })
        expect(viewFromParams(viewParams('me', 'inbox'), two)?.isAllInboxes).toBe(false)
        expect(viewFromParams(viewParams('me', 'all'), two)?.folder).toBe('all')
    })

    test('a mailbox that the person does not read and an unknown folder give the own inbox', () => {
        const view = viewFromParams({ mailbox: 'other', folder: 'what' }, two)
        expect(view).toMatchObject({ mailboxes: ['me'], folder: 'inbox', isAllInboxes: false })
    })

    test('a lost mailbox is said, and stays said after the address has no name of it', () => {
        expect(viewFromParams({ mailbox: 'other' }, two)?.isGone).toBe(true)
        expect(viewFromParams({ gone: '1' }, two)).toMatchObject({
            isGone: true,
            isAllInboxes: true,
        })
        expect(viewFromParams({ mailbox: 'sales' }, two)?.isGone).toBe(false)
    })

    test('a person with no personal mailbox gets the first one', () => {
        expect(viewFromParams({}, { own: null, all: ['sales'] })?.mailboxes).toEqual(['sales'])
    })

    test('no mailbox is no view', () => {
        expect(viewFromParams({}, { own: null, all: [] })).toBeNull()
    })

    test('the drafts of all inboxes are those of the address only with a mailbox', () => {
        expect(viewFromParams({ folder: 'drafts' }, two)).toMatchObject({
            mailboxes: ['me'],
            folder: 'drafts',
        })
    })
})
