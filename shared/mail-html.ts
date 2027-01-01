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
