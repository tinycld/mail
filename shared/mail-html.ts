// The HTML of `GET /api/mailproto/messages/<id>/html`, as the screen and the image route read it. That route writes
// each attribute as ` name="value"`, writes each `<` of a text as `&lt;`, and writes the URL of a remote image in
// `data-src`. So a match of whole tags needs no HTML parser, which server code and a native screen do not have.

// A whole tag, with the values of its attributes, so that no match starts inside a value
const TAG = /<[a-zA-Z][^\s/>]*(?:\s+[^\s"'<>/=]+(?:="[^"]*")?)*\s*\/?>/g
const ATTRIBUTE = /\s+([^\s"'<>/=]+)(?:="([^"]*)")?/g
const IMAGE = /^<img[\s/>]/i

const DECODED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }

const decode = (value: string) =>
    value.replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name: string) => DECODED[name] ?? '')

const encode = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export const IMAGE_PATH = '/api/mail/image'

const partsPath = (message: string) => `/api/mailproto/messages/${message}/parts/`
const PART = /^\/api\/mailproto\/messages\/([^/]+)\/parts\/([0-9]+(?:\.[0-9]+)*)$/

/** Where an image of a mail comes from. */
export type ImageSource =
    | { kind: 'remote'; url: string }
    | { kind: 'part'; message: string; part: string }
    | { kind: 'data'; url: string }
    | { kind: 'none' }

function attributesOf(tag: string) {
    return [...tag.matchAll(ATTRIBUTE)].map(([whole, name = '', value = '']) => ({
        whole,
        name: name.toLowerCase(),
        value: decode(value),
    }))
}

function sourceOf(attributes: ReturnType<typeof attributesOf>): ImageSource {
    const read = (name: string) => attributes.find(a => a.name === name)?.value
    const remote = read('data-src')
    if (remote !== undefined) return { kind: 'remote', url: remote }
    const src = read('src') ?? ''
    const part = PART.exec(src)
    if (part) return { kind: 'part', message: part[1] ?? '', part: part[2] ?? '' }
    // An image only: a `data:` URL of another type does not load in an `img`
    if (src.startsWith('data:image/')) return { kind: 'data', url: src }
    return { kind: 'none' }
}

const imagesOf = (html: string) =>
    [...html.matchAll(TAG)]
        .map(([tag]) => tag)
        .filter(tag => IMAGE.test(tag))
        .map(tag => sourceOf(attributesOf(tag)))

/** The URLs of the remote images, as the message has them. */
export const remoteImageUrls = (html: string) =>
    imagesOf(html).flatMap(image => (image.kind === 'remote' ? [image.url] : []))

// The most characters of one value that the reader of parts keeps. A value can have some MiB (a `data:` picture), and a
// URL that is longer than this cannot be in the address of a request
const MOST_VALUE = 16 * 1024
// A tag of more characters than this is dropped: each value is bounded, and this bounds their number
const MOST_TAG = 256 * 1024
// The end of a tag, or the quote that starts a value, which can hold a `>`
const STOP = /[">]/g

/**
 * The image tags of a text that comes in parts. It keeps only the open tag, and of each value only its start. A `<` of a
 * text is `&lt;`, so each `<` starts a tag.
 */
function imageTagScanner() {
    let tag = ''
    // The characters of the open value so far, or -1 outside a value
    let value = -1

    // One character above `MOST_TAG` stays, which marks the tag as too long
    const keep = (piece: string) => {
        tag += piece.slice(0, MOST_TAG + 1 - tag.length)
    }

    /** Reads the open value from `at`, and gives the index after what it read. */
    const readValue = (text: string, at: number) => {
        const close = text.indexOf('"', at)
        const end = close === -1 ? text.length : close
        keep(text.slice(at, Math.min(end, at + Math.max(0, MOST_VALUE - value))))
        value += end - at
        if (close === -1) return text.length
        keep('"')
        value = -1
        return close + 1
    }

    return (text: string) => {
        let images = ''
        let at = 0
        while (at < text.length) {
            if (value >= 0) {
                at = readValue(text, at)
            } else if (tag === '') {
                const open = text.indexOf('<', at)
                if (open === -1) break
                tag = '<'
                at = open + 1
            } else {
                STOP.lastIndex = at
                const stop = STOP.exec(text)?.[0]
                const end = stop ? STOP.lastIndex : text.length
                keep(text.slice(at, end))
                at = end
                if (stop === '"') value = 0
                if (stop === '>') {
                    if (tag.length <= MOST_TAG && IMAGE.test(tag)) images += tag
                    tag = ''
                }
            }
        }
        return images
    }
}

/** The bytes of a character of UTF-8 that starts with `first`, which is `11xxxxxx`. */
function sizeOfCharacter(first: number) {
    if (first >= 0xf0) return 4
    return first >= 0xe0 ? 3 : 2
}

/** The length of the start of `bytes` that does not end in a part of a character of UTF-8. */
function wholeCharacters(bytes: Uint8Array) {
    // A character has at most 4 bytes, and only its first byte is `11xxxxxx`
    for (let back = 1; back <= Math.min(3, bytes.length); back += 1) {
        const byte = bytes[bytes.length - back] ?? 0
        if (byte < 0x80) break
        if (byte < 0xc0) continue
        return sizeOfCharacter(byte) > back ? bytes.length - back : bytes.length
    }
    return bytes.length
}

/**
 * `remoteImageUrls` for a large HTML whose bytes come in parts, so that the whole text is never in memory. `push` and
 * `end` give the URLs of the images that became complete.
 */
export function remoteImageReader() {
    // The `TextDecoder` of server code has no `stream` option, so each call gets whole characters
    // Else each call drops a U+FEFF at the start of its bytes, which is a character of the text
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
    const imageTags = imageTagScanner()
    let cut = new Uint8Array(0)
    const urlsOf = (bytes: Uint8Array) => remoteImageUrls(imageTags(decoder.decode(bytes)))
    return {
        push(bytes: Uint8Array) {
            const joined = new Uint8Array(cut.length + bytes.length)
            joined.set(cut)
            joined.set(bytes, cut.length)
            const length = wholeCharacters(joined)
            cut = joined.slice(length)
            return urlsOf(joined.subarray(0, length))
        },
        end() {
            return urlsOf(cut)
        },
    }
}

/** The parts of the message `message` that its images show, each one time. */
export function inlinePartIds(html: string, message: string): string[] {
    const path = partsPath(message)
    const ids = imagesOf(html).flatMap(image =>
        image.kind === 'part' && partsPath(image.message) === path ? [image.part] : []
    )
    return [...new Set(ids)]
}

// The frame of the screen loads these at most some at a time, so that a mail with many pictures does not ask for all of
// them at one time: `imagesAtOnce` of `HtmlSurface` of core
const QUEUED = 'data-surface-src'
const SOURCES = ['src', 'data-src', QUEUED]

/**
 * `html` with the address of `addressOf` on each image. An image with no address keeps no source, so nothing but these
 * addresses can load. A `data:` image stays. A remote image gets its address for the queue of the frame.
 */
export function rewriteImages(
    html: string,
    addressOf: (image: Exclude<ImageSource, { kind: 'data' | 'none' }>) => string | null
): string {
    return html.replace(TAG, tag => {
        if (!IMAGE.test(tag)) return tag
        const attributes = attributesOf(tag)
        const source = sourceOf(attributes)
        const address = addressFor(source, addressOf)
        const kept = attributes
            .filter(a => !SOURCES.includes(a.name))
            .map(a => a.whole)
            .join('')
        const name = source.kind === 'remote' ? QUEUED : 'src'
        const src = address === null ? '' : ` ${name}="${encode(address)}"`
        return `<img${kept}${src}>`
    })
}

function addressFor(
    source: ImageSource,
    addressOf: (image: Exclude<ImageSource, { kind: 'data' | 'none' }>) => string | null
) {
    if (source.kind === 'none') return null
    if (source.kind === 'data') return source.url
    return addressOf(source)
}

/**
 * The address of a remote image of a mail on our server, for one user and one message (the token). It has no origin: the
 * document that shows the mail has the server as its base.
 */
export const imageAddress = (token: string, url: string) =>
    `${IMAGE_PATH}?${new URLSearchParams({ t: token, u: url })}`
