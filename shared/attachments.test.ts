import { describe, expect, test } from 'vitest'
import {
    attachmentsOf,
    hasPreview,
    inlineToLoad,
    MAX_INLINE_BYTES,
    MAX_INLINE_IMAGES,
    type MessagePart,
    mayHaveHtml,
    safeName,
} from './attachments'

const part = (id: string, type: string, more: Partial<MessagePart> = {}): MessagePart => ({
    id,
    type,
    size: 10,
    ...more,
})

describe('mayHaveHtml', () => {
    const text = part('1', 'text/plain')

    test.each([
        ['a text only', [text]],
        ['an empty HTML part', [text, part('2', 'text/html', { size: 0 })]],
        ['an HTML file', [text, part('2', 'text/html', { disposition: 'attachment' })]],
        ['a forwarded message', [text, part('2', 'message/rfc822')]],
    ])('none: %s', (_name, parts) => {
        expect(mayHaveHtml(parts)).toBe(false)
    })

    test.each([
        ['an HTML part', [text, part('2', 'text/html')]],
        ['an inline HTML part', [part('1', 'text/html', { disposition: 'inline' })]],
    ])('one: %s', (_name, parts) => {
        expect(mayHaveHtml(parts)).toBe(true)
    })

    // Only the server can tell then
    test.each([
        ['no list', null],
        ['an empty list', []],
        ['a list of another shape', [{ type: 'text/plain' }]],
    ])('not known: %s', (_name, parts) => {
        expect(mayHaveHtml(parts)).toBe(true)
    })
})

describe('safeName', () => {
    test('keeps a plain name', () => {
        expect(safeName('Report 2026.pdf')).toBe('Report 2026.pdf')
    })

    test('takes out a path, controls and marks that turn the text', () => {
        expect(safeName('../../etc/passwd')).toBe('_.._etc_passwd')
        expect(safeName('a\\b:c.txt')).toBe('a_b_c.txt')
        // RIGHT-TO-LEFT OVERRIDE shows `invoice‮fdp.exe` as `invoiceexe.pdf`
        expect(safeName('invoice‮fdp.exe')).toBe('invoicefdp.exe')
        expect(safeName('a\u0000b\r\n​c.txt')).toBe('abc.txt')
    })

    test('hides no end of a name', () => {
        // Many spaces, or characters that show as a space, push `.exe` out of view
        expect(safeName(`invoice.pdf${' '.repeat(60)}.exe`)).toBe('invoice.pdf .exe')
        expect(safeName('invoice.pdf\u3164\u3164\u2800\u00a0\u3000\u115f.exe')).toBe(
            'invoice.pdf .exe'
        )
        expect(safeName('a.pdf.exe')).toBe('a.pdf.exe')
        // A system drops the dots and spaces at the end: the name says the end that stays
        expect(safeName('run.exe . .')).toBe('run.exe')
        const long = safeName(`invoice.pdf${'x'.repeat(300)}.exe`)
        expect(long.endsWith('.exe')).toBe(true)
        expect(long).toHaveLength(100)
    })

    test('has a name when nothing stays', () => {
        for (const name of ['', null, '...', '‮', '  ']) {
            expect(safeName(name)).toBe('attachment')
        }
    })

    test('cuts a long name and keeps its extension', () => {
        const cut = safeName(`${'x'.repeat(300)}.pdf`)
        expect(cut).toHaveLength(100)
        expect(cut.endsWith('.pdf')).toBe(true)
    })
})

describe('attachmentsOf', () => {
    const parts = [
        part('1', 'multipart/mixed'),
        part('1.1', 'text/plain'),
        part('1.2', 'text/html'),
        part('2', 'image/png', { disposition: 'inline' }),
        part('3', 'text/plain', { disposition: 'attachment', name: 'notes.txt' }),
        part('4', 'application/pdf', { name: 'a.pdf' }),
        part('5', 'image/png', { disposition: 'inline' }),
    ]

    test('each file of the mail, and no body text or image that the body shows', () => {
        expect(attachmentsOf(parts, ['2']).map(each => each.id)).toEqual(['3', '4', '5'])
        expect(attachmentsOf(parts, []).map(each => each.id)).toEqual(['2', '3', '4', '5'])
    })

    test('gives a safe name and a type that is a type', () => {
        const [first] = attachmentsOf([part('1', 'bad type"', { name: '../x' })], [])
        expect(first).toMatchObject({ name: '_x', type: 'application/octet-stream', size: 10 })
    })

    test('a value that is no part list gives no file', () => {
        expect(attachmentsOf(null, [])).toEqual([])
        expect(attachmentsOf([{ id: 1 }], [])).toEqual([])
    })
})

describe('inlineToLoad', () => {
    test('at most so many images', () => {
        const ids = Array.from({ length: MAX_INLINE_IMAGES + 5 }, (_, at) => String(at + 1))
        const parts = ids.map(id => part(id, 'image/png'))
        expect(inlineToLoad(ids, parts)).toEqual(ids.slice(0, MAX_INLINE_IMAGES))
    })

    test('at most so many bytes, and a later small image still loads', () => {
        const parts = [
            part('1', 'image/png', { size: MAX_INLINE_BYTES - 5 }),
            part('2', 'image/png', { size: 100 }),
            part('3', 'image/png', { size: 5 }),
        ]
        expect(inlineToLoad(['1', '2', '3'], parts)).toEqual(['1', '3'])
    })

    test('images only, no SVG and no part that the list does not have', () => {
        const parts = [part('1', 'image/svg+xml'), part('2', 'text/html'), part('3', 'image/gif')]
        expect(inlineToLoad(['1', '2', '3', '9'], parts)).toEqual(['3'])
    })
})

test('a preview for a picture and a PDF, and for nothing that can run', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']) {
        expect(hasPreview(type)).toBe(true)
    }
    for (const type of ['image/svg+xml', 'text/html', 'text/javascript', 'application/zip']) {
        expect(hasPreview(type)).toBe(false)
    }
})
