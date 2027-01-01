import { describe, expect, test } from 'vitest'
import { AUTOMATIC_REASON, isAutomatic, markAutomatic, wasMarked } from './automatic'

const SENDER = 'ann@example.test'

describe('a header makes the mail automatic', () => {
    test.each<[string, Record<string, string[]>]>([
        ['an automatic reply', { 'auto-submitted': ['auto-replied'] }],
        ['upper case and spaces', { 'auto-submitted': ['  AUTO-GENERATED  '] }],
        ['parameters', { 'auto-submitted': ['auto-replied; owner-email="x@example.test"'] }],
        ['one of two values', { 'auto-submitted': ['no', 'auto-generated'] }],
        ['an empty value', { 'auto-submitted': [''] }],
        ['our loop header', { 'x-tinycld-loop': ['tinycld.example.test'] }],
        ['an empty loop header', { 'x-tinycld-loop': [''] }],
        ['precedence bulk', { precedence: ['bulk'] }],
        ['precedence list', { precedence: [' List '] }],
        ['precedence junk', { precedence: ['JUNK'] }],
        ['precedence with a comment', { precedence: ['bulk (news)'] }],
        ['one of two precedences', { precedence: ['first-class', 'bulk'] }],
        ['precedence auto_reply', { precedence: ['Auto_Reply'] }],
        ['suppress all answers', { 'x-auto-response-suppress': ['All'] }],
        ['suppress automatic replies', { 'x-auto-response-suppress': ['DR, AutoReply'] }],
        ['suppress out of office', { 'x-auto-response-suppress': [' oof '] }],
        ['a mailing list', { 'list-id': ['News <news.example.test>'] }],
    ])('%s', (_name, headers) => {
        expect(isAutomatic(headers, SENDER)).toBe(true)
    })

    test.each<[string, Record<string, string[]>]>([
        ['no header of the kind', { subject: ['Auto-Submitted: auto-replied'] }],
        ['auto-submitted no', { 'auto-submitted': ['no'] }],
        ['no with a comment', { 'auto-submitted': ['No; a person wrote this'] }],
        ['no with a comment in brackets', { 'auto-submitted': [' NO (a person)'] }],
        ['another precedence', { precedence: ['first-class'] }],
        ['suppress receipts only', { 'x-auto-response-suppress': ['DR, RN, NRN'] }],
    ])('but not %s', (_name, headers) => {
        expect(isAutomatic(headers, SENDER)).toBe(false)
    })
})

test('an empty sender of the envelope makes the mail automatic', () => {
    expect(isAutomatic({}, '')).toBe(true)
    expect(isAutomatic({}, '<>')).toBe(true)
    expect(isAutomatic({}, ' ')).toBe(true)
})

// The server cuts the header list at 64 KiB of names and values, and does not say so
test('a header list that can be cut makes the mail automatic', () => {
    const pad = (count: number) => ({ 'x-pad': Array<string>(count).fill('a'.repeat(1019)) })
    expect(isAutomatic(pad(40), SENDER)).toBe(false)
    expect(isAutomatic(pad(60), SENDER)).toBe(true)
    // The size is in bytes: each character here has two
    expect(isAutomatic({ 'x-pad': ['é'.repeat(29 * 1024)] }, SENDER)).toBe(true)
})

test('the filter gives a reason and no verdict', () => {
    const headers = { precedence: ['bulk'] }
    expect(markAutomatic({ headers, envelope: { from: SENDER } })).toEqual({
        reason: AUTOMATIC_REASON,
    })
    expect(markAutomatic({ headers: {}, envelope: { from: SENDER } })).toBeUndefined()
})

describe('the reasons of a stored message', () => {
    const full = (count: number) => Array.from({ length: count }, (_, at) => `r${at}`).join(' ')

    test.each([
        'app_automatic',
        'no_date app_automatic',
        // Our filter did not run, or another one did not: nobody knows if the mail is automatic
        'registry_error',
        'no_date registry_tempfail',
        // Our code can be cut from a full list
        full(16),
    ])('%s', reasons => {
        expect(wasMarked(reasons)).toBe(true)
    })

    test.each([
        '',
        null,
        'no_date no_message_id',
        'app_automatic_not registry_error_x',
        full(15),
    ])('but not %s', reasons => {
        expect(wasMarked(reasons)).toBe(false)
    })
})
