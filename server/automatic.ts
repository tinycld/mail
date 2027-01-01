// The mark of automatic mail (RFC 3834). No rule sends a mail because of a marked one, so a doubt gives the mark: a mail
// that is wrongly marked gets no answer, and a mail that is wrongly not marked can start a loop of mails. The mark stops
// only sends, never a notification or a label.

export const AUTOMATIC_REASON = 'app_automatic'

type Headers = Readonly<Record<string, readonly string[] | undefined>>

// The server ends the header list of a filter before the first field that passes 64 KiB, and does not say that it did.
// A list with more than this can be cut by a field of up to 8 KiB, which holds the usual fields. A cut by one larger
// field is not visible here: then the list can be small.
const CUT_LIST_BYTES = (64 - 8) * 1024

const encoder = new TextEncoder()
const bytesOf = (text: string) => encoder.encode(text).length

const mayBeCut = (headers: Headers) =>
    Object.entries(headers).reduce(
        (sum, [name, values = []]) =>
            values.reduce((size, value) => size + bytesOf(name) + bytesOf(value), sum),
        0
    ) > CUT_LIST_BYTES

/** The first word of a value, before its parameters and comments. */
const keywordOf = (value: string) => value.split(/[;(]/, 1)[0].trim().toLowerCase()

const BULK: ReadonlySet<string> = new Set(['bulk', 'list', 'junk', 'auto_reply'])

// The values of `X-Auto-Response-Suppress` (Microsoft) that ask for no automatic reply
const NO_REPLY: ReadonlySet<string> = new Set(['all', 'autoreply', 'oof'])

const asksForNoReply = (value: string) =>
    value.split(',').some(each => NO_REPLY.has(each.trim().toLowerCase()))

export function isAutomatic(headers: Headers, envelopeFrom: string): boolean {
    const sender = envelopeFrom.trim()
    if (sender === '' || sender === '<>') return true
    if (headers['auto-submitted']?.some(value => keywordOf(value) !== 'no')) return true
    if (headers['x-tinycld-loop'] !== undefined) return true
    if (headers.precedence?.some(value => BULK.has(keywordOf(value)))) return true
    if (headers['x-auto-response-suppress']?.some(asksForNoReply)) return true
    // A mailing list
    if (headers['list-id'] !== undefined) return true
    return mayBeCut(headers)
}

/** The entry of `mailproto.filters`: it adds a reason to the message, and never a verdict. */
export function markAutomatic({
    headers,
    envelope,
}: {
    headers: Headers
    envelope: { readonly from: string }
}) {
    return isAutomatic(headers, envelope.from) ? { reason: AUTOMATIC_REASON } : undefined
}

// With `registry_error` or `registry_tempfail`, a filter of an app did not run, and it can be ours
const DOUBT: ReadonlySet<string> = new Set([
    AUTOMATIC_REASON,
    'registry_error',
    'registry_tempfail',
])

// A message keeps at most 16 codes, so a full list can have lost ours
const MOST_REASONS = 16

/** `reasons` of a message: its codes with one space between. */
export function wasMarked(reasons: string | null): boolean {
    const codes = (reasons ?? '').split(' ').filter(code => code !== '')
    return codes.length >= MOST_REASONS || codes.some(code => DOUBT.has(code))
}
