import { describe, expect, test } from 'vitest'
import {
    EMPTY_SEARCH,
    filterPlan,
    hasWordStarting,
    isSearchOn,
    type SearchForm,
    searchFormSchema,
    searchPlan,
    searchTerms,
} from './search-form'

const form = (values: Partial<SearchForm>): SearchForm => ({ ...EMPTY_SEARCH, ...values })
const bytesOf = (text: string) => new TextEncoder().encode(text).length
const day = (year: number, month: number, date: number, end = false) =>
    end
        ? new Date(year, month - 1, date, 23, 59, 59, 999).getTime()
        : new Date(year, month - 1, date).getTime()

describe('searchTerms', () => {
    test('each run of letters and digits is a term', () => {
        expect(searchTerms(' alice.doe@example.test, "Plan-B"! ')).toEqual([
            'alice',
            'doe',
            'example',
            'test',
            'Plan',
            'B',
        ])
    })

    test('a text of signs alone has no term', () => {
        expect(searchTerms('-!@ "...')).toEqual([])
    })

    test('an accent that is a character of its own stays with its letter', () => {
        expect(searchTerms('Zoe\u0301 Ren')).toEqual(['Zoe\u0301', 'Ren'])
    })

    test('at most 16 terms', () => {
        const typed = Array.from({ length: 20 }, (_, n) => `w${n}`).join(' ')
        expect(searchTerms(typed)).toHaveLength(16)
    })

    test('at most 256 bytes, with letters of more than one byte', () => {
        const terms = searchTerms(`${'é'.repeat(100)} ${'ü'.repeat(100)}`)
        expect(terms).toEqual(['é'.repeat(100)])
        expect(bytesOf(terms.join(' '))).toBeLessThanOrEqual(256)
    })

    test('one term that is too long is cut at a whole character', () => {
        expect(searchTerms('日'.repeat(100))).toEqual(['日'.repeat(85)])
    })
})

describe('searchPlan', () => {
    test('the search box searches all fields', () => {
        expect(searchPlan(form({ q: 'quarterly report' }))).toEqual([
            { label: 'the search box', text: 'quarterly report', prefix: true, where: {} },
        ])
    })

    test('each field of the panel has its fields of the index', () => {
        const fieldsOf = (values: Partial<SearchForm>) => searchPlan(form(values))[0]?.fields
        expect(fieldsOf({ from: 'ann' })).toEqual(['from_address', 'from_name'])
        expect(fieldsOf({ to: 'ann' })).toEqual(['to_text'])
        expect(fieldsOf({ subject: 'plan' })).toEqual(['subject'])
        expect(fieldsOf({ body: 'plan' })).toEqual(['body_text'])
    })

    test('two sets of fields are two parts with the same filter', () => {
        const plan = searchPlan(
            form({ from: 'ann', body: 'plan', mailbox: 'box1', hasFiles: true })
        )
        expect(plan.map(part => part.text)).toEqual(['ann', 'plan'])
        expect(plan.map(part => part.where)).toEqual([
            { mailbox: 'box1', hasFiles: true },
            { mailbox: 'box1', hasFiles: true },
        ])
    })

    test('the date is a range of the chosen time before and after the day', () => {
        const [part] = searchPlan(form({ q: 'plan', within: '1w', date: '2026-03-10' }))
        expect(part?.where).toEqual({ after: day(2026, 3, 3), before: day(2026, 3, 17, true) })
    })

    test('with no date, the range is around today', () => {
        const [part] = searchPlan(form({ q: 'plan', within: '1d' }), new Date(2026, 4, 5, 13))
        expect(part?.where).toEqual({ after: day(2026, 5, 4), before: day(2026, 5, 6, true) })
    })

    test('a folder is no part of the request', () => {
        expect(searchPlan(form({ q: 'plan', folder: 'trash' }))[0]?.where).toEqual({})
    })

    test('a last term of one letter is not sent, and is read on the device (G200)', () => {
        expect(searchPlan(form({ q: 'alice.j' }))).toEqual([
            {
                label: 'the search box',
                text: 'alice',
                prefix: false,
                letter: 'j',
                where: {},
            },
        ])
    })

    test('one letter alone sends nothing', () => {
        expect(searchPlan(form({ q: 'j' }))).toEqual([
            { label: 'the search box', text: '', prefix: false, letter: 'j', where: {} },
        ])
    })

    test('a one-letter term that is not the last one is sent', () => {
        expect(searchPlan(form({ q: 'a plan' }))[0]).toMatchObject({
            text: 'a plan',
            prefix: true,
        })
    })

    test('signs alone and filters alone give no part', () => {
        expect(searchPlan(form({ q: '!!!' }))).toEqual([])
        expect(searchPlan(form({ hasFiles: true, folder: 'sent' }))).toEqual([])
    })

    test('a form that the schema refuses gives no part', () => {
        expect(searchPlan(form({ q: 'one', from: 'two', body: 'three' }))).toEqual([])
    })
})

describe('searchFormSchema', () => {
    const errorsOf = (values: Partial<SearchForm>) =>
        searchFormSchema.safeParse(form(values)).error?.issues.map(issue => issue.path[0]) ?? []

    test('refuses a third set of fields, at the search box when it has text', () => {
        expect(errorsOf({ from: 'a', to: 'b', subject: 'c' })).toEqual(['subject'])
        expect(errorsOf({ q: 'x', from: 'a', body: 'c' })).toEqual(['q'])
        expect(errorsOf({ q: 'x', from: 'a' })).toEqual([])
    })

    test('refuses a field of the panel with no letter and no number', () => {
        expect(errorsOf({ from: '@' })).toEqual(['from'])
        expect(errorsOf({ q: '@' })).toEqual([])
    })

    test('refuses a date that the calendar does not have, only with a range', () => {
        expect(errorsOf({ within: '1d', date: '2026-02-30' })).toEqual(['date'])
        expect(errorsOf({ within: '1d', date: '' })).toEqual([])
        expect(errorsOf({ date: 'nonsense' })).toEqual([])
    })
})

describe('filterPlan', () => {
    test('a form with a filter and no text is a list', () => {
        expect(filterPlan(form({ hasFiles: true, mailbox: 'box1' }))).toEqual({
            where: { hasFiles: true, mailbox: 'box1' },
            folder: '',
        })
        expect(filterPlan(form({ folder: 'trash' }))).toEqual({ where: {}, folder: 'trash' })
        expect(filterPlan(form({ within: '1d', date: '2026-03-10' }))).toEqual({
            where: { after: day(2026, 3, 9), before: day(2026, 3, 11, true) },
            folder: '',
        })
    })

    test('a form with any text, or with no filter, is none', () => {
        expect(filterPlan(EMPTY_SEARCH)).toBeNull()
        expect(filterPlan(form({ date: '2026-03-10' }))).toBeNull()
        expect(filterPlan(form({ q: 'word', hasFiles: true }))).toBeNull()
        expect(filterPlan(form({ q: '@', hasFiles: true }))).toBeNull()
        expect(filterPlan(form({ from: 'ann', folder: 'sent' }))).toBeNull()
    })

    test('a form that the schema refuses is none', () => {
        expect(filterPlan(form({ within: '1d', date: 'nonsense' }))).toBeNull()
    })
})

describe('isSearchOn', () => {
    test('is on with a text or a filter', () => {
        expect(isSearchOn(EMPTY_SEARCH)).toBe(false)
        expect(isSearchOn(form({ q: '  ' }))).toBe(false)
        expect(isSearchOn(form({ date: '2026-01-01' }))).toBe(false)
        expect(isSearchOn(form({ q: 'a' }))).toBe(true)
        expect(isSearchOn(form({ hasFiles: true }))).toBe(true)
        expect(isSearchOn(form({ folder: 'sent' }))).toBe(true)
        expect(isSearchOn(form({ mailbox: 'box1' }))).toBe(true)
    })
})

describe('hasWordStarting', () => {
    const hit = { subject: 'Über uns', from_name: 'Alice', body_text: 'x.johnson' }

    test('reads the start of each word with no regard to case or accents', () => {
        expect(hasWordStarting(hit, 'u')).toBe(true)
        expect(hasWordStarting(hit, 'J')).toBe(true)
        expect(hasWordStarting(hit, 'n')).toBe(false)
    })

    test('reads only the fields of the part', () => {
        expect(hasWordStarting(hit, 'j', ['subject'])).toBe(false)
        expect(hasWordStarting(hit, 'a', ['from_address', 'from_name'])).toBe(true)
    })
})
