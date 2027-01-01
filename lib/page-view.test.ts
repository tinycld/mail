import { describe, expect, test } from 'vitest'
import { decidedPageView, pageView } from './page-view'

const boxes = [
    {
        id: 'box',
        folders: { inbox: 'in', archive: 'ar', trash: 'tr', sent: 'se', junk: 'ju', drafts: 'dr' },
    },
]
const rowIn = (folder: string) => ({
    id: folder,
    thread: 't',
    mailbox: 'box',
    folder,
    received_at: 0,
})

describe('pageView', () => {
    test('a thread that is only in the archive is seen as All Mail', () => {
        expect(pageView([rowIn('ar')], 'inbox', boxes)).toBe('all')
    })

    test('a thread that is only in the trash is seen as All Mail', () => {
        expect(pageView([rowIn('tr'), rowIn('tr')], 'inbox', boxes)).toBe('all')
    })

    test('a thread with a row in the folder keeps the folder', () => {
        expect(pageView([rowIn('se'), rowIn('in')], 'inbox', boxes)).toBe('inbox')
    })

    test('with no rows or no folders yet, nothing is decided', () => {
        expect(pageView([], 'inbox', boxes)).toBe('inbox')
        expect(pageView([rowIn('ar')], 'inbox', [])).toBe('inbox')
    })
})

describe('decidedPageView', () => {
    // An action of more rows than one write takes is planned again for each part, after the first part moved its rows
    test('keeps the view of the first rows', () => {
        const view = decidedPageView('trash', boxes)
        expect(view([rowIn('ar')])).toBe('all')
        expect(view([rowIn('tr')])).toBe('all')
    })
})
