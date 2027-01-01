// The HTML of `GET /api/mailproto/messages/<id>/html`: where its images come from.
import { expect, test } from 'vitest'
import {
    imageAddress,
    inlinePartIds,
    remoteImageReader,
    remoteImageUrls,
    rewriteImages,
} from './mail-html'

const PARTS = '/api/mailproto/messages/m1/parts/'

test('the remote images of a document are the decoded data-src values of its images', () => {
    const html =
        '<p>Hi</p><img data-src="https://example.test/a.png?x=1&amp;y=2" alt=""><img width="1" data-src="http://example.test/b">'
    expect(remoteImageUrls(html)).toEqual([
        'https://example.test/a.png?x=1&y=2',
        'http://example.test/b',
    ])
})

test('a text and the value of an attribute are no image', () => {
    const html =
        '<p>&lt;img data-src="https://example.test/text"&gt;</p><a title="<img data-src=">x</a><span title="<img data-src=&quot;https://example.test/attr&quot;>">y</span>'
    expect(remoteImageUrls(html)).toEqual([])
    expect(rewriteImages(html, () => 'changed')).toBe(html)
})

test('the parts of the inline images are those of this message only, each one time', () => {
    const html = `<img src="${PARTS}2"><img src="${PARTS}1.2"><img src="${PARTS}2"><img src="/api/mailproto/messages/other/parts/3"><img src="/api/files/x">`
    expect(inlinePartIds(html, 'm1')).toEqual(['2', '1.2'])
})

test('each image gets the address that the caller gives, and no other one', () => {
    const html = `<img data-src="https://example.test/a?b&amp;c" alt="A"><img src="${PARTS}2" width="5"><img src="data:image/png;base64,AA=="><img src="/api/other"><img src="https://example.test/direct">`
    const out = rewriteImages(html, image => {
        if (image.kind === 'remote') return `/proxy?u=${encodeURIComponent(image.url)}&t="`
        return image.kind === 'part' && image.part === '2' ? 'data:image/gif;base64,BB==' : null
    })
    expect(out).toBe(
        '<img alt="A" data-surface-src="/proxy?u=https%3A%2F%2Fexample.test%2Fa%3Fb%26c&amp;t=&quot;"><img width="5" src="data:image/gif;base64,BB=="><img src="data:image/png;base64,AA=="><img><img>'
    )
})

test('an address that the sender wrote for the queue of the frame goes away', () => {
    const html = '<img data-surface-src="https://example.test/direct" alt="x">'
    expect(rewriteImages(html, () => 'changed')).toBe('<img alt="x">')
})

test('an image that the caller has no address for keeps no source', () => {
    expect(rewriteImages(`<img src="${PARTS}9" alt="logo">`, () => null)).toBe('<img alt="logo">')
})

/** The URLs that the reader gives for the bytes of `html` in the parts that end at `cuts`. */
function readInParts(html: string, cuts: number[]) {
    const bytes = new TextEncoder().encode(html)
    const reader = remoteImageReader()
    const urls = [0, ...cuts].flatMap((from, at) => reader.push(bytes.slice(from, cuts[at])))
    return [...urls, ...reader.end()]
}

const CUT =
    'a > "b" = <p title="x > <img data-src=&quot;no&quot;> =" lang="de">ü €</p><img data-src="https://example.test/ü?a=1&amp;b=>2" alt="<b>"><br/><img\r\n width="1" data-src="https://example.test/😀"></p>='

test('a reader of parts gives the same URLs as the whole text, at each byte', () => {
    const whole = remoteImageUrls(CUT)
    expect(whole).toHaveLength(2)
    const length = new TextEncoder().encode(CUT).length
    const bytes = Array.from({ length: length + 1 }, (_, at) => at)
    for (const at of bytes) expect([at, readInParts(CUT, [at])]).toEqual([at, whole])
    expect(readInParts(CUT, bytes)).toEqual(whole)
})

test('a reader of parts keeps a U+FEFF at the start of a part', () => {
    const html = '<img data-src="https://example.test/\uFEFFa">'
    const at = new TextEncoder().encode('<img data-src="https://example.test/').length
    expect(readInParts(html, [at])).toEqual(['https://example.test/\uFEFFa'])
})

test('a reader of parts drops a tag above 256 KiB and reads the next one', () => {
    // Values in quotes, which can hold `>` and `<`, also after the bound
    const values = ` title="a>b<img data-src=x>"`.repeat(20_000)
    const html = `<img data-src="https://example.test/big"${values}><img data-src="https://example.test/next">`
    const parts = Array.from({ length: 10 }, (_, at) => (at + 1) * 60_000)
    expect(readInParts(html, parts)).toEqual(['https://example.test/next'])
})

test('a reader of parts keeps a bounded start of a long value', () => {
    const long = 'x'.repeat(100_000)
    const html = `<img alt="${long}" data-src="https://example.test/a"><img data-src="https://example.test/${long}">`
    const parts = Array.from({ length: 30 }, (_, at) => at * 7_000)
    const [first, second = ''] = readInParts(html, parts)
    expect(first).toBe('https://example.test/a')
    // Longer than a request can have, so no picture is asked for with it
    expect(second).toHaveLength(16 * 1024)
})

test('the address of a picture is on the server of the page, with the token and the URL', () => {
    const address = imageAddress('a.b', 'https://example.test/x?y=1&z=2')
    expect(address.startsWith('/api/mail/image?')).toBe(true)
    const url = new URL(address, 'https://mail.test')
    expect(url.origin + url.pathname).toBe('https://mail.test/api/mail/image')
    expect(url.searchParams.get('t')).toBe('a.b')
    expect(url.searchParams.get('u')).toBe('https://example.test/x?y=1&z=2')
})
