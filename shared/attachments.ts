// The files of a mail: the part list of `mailproto` (`messages.parts`), which of them the body shows, and a name that is
// safe to show and to save.
import { z } from 'zod'

const partSchema = z.object({
    id: z.string(),
    type: z.string(),
    disposition: z.string().nullish(),
    name: z.string().nullish(),
    size: z.number(),
})

export type MessagePart = z.infer<typeof partSchema>

export interface Attachment {
    id: string
    /** A media type. One that is no media type is `application/octet-stream`. */
    type: string
    name: string
    size: number
}

export const MAX_INLINE_IMAGES = 20
export const MAX_INLINE_BYTES = 10 * 1024 * 1024

const MAX_NAME = 100
const TYPE = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/
// The picture types that an image element shows. An SVG is a document, so it is not one of them
const PICTURES = new Set([
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'image/avif',
    'image/bmp',
    'image/x-icon',
])

const partsOf = (value: unknown): MessagePart[] => {
    const parts = z.array(partSchema).safeParse(value)
    return parts.success ? parts.data : []
}

/**
 * A file name from a mail, which anybody wrote: no path, no control character, and no character that is not seen or that
 * turns the direction of the text (`\p{Cf}`), so that `exe.pdf` does not show as `pdf.exe`. A run of spaces and of
 * blank characters is one space, and no dot or space ends the name, so that nothing pushes the true end out of view.
 */
export function safeName(name: string | null | undefined): string {
    const clean = (name ?? '')
        .replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
        // U+2800, the empty braille pattern, is no space to Unicode
        .replace(/[\s\u2800]+/g, ' ')
        .replace(/[/\\:*?"<>|]/g, '_')
        .replace(/^[ .]+/, '')
        .replace(/[ .]+$/, '')
    if (clean === '') return 'attachment'
    const letters = [...clean]
    if (letters.length <= MAX_NAME) return clean
    const extension = /\.[^.]{1,16}$/.exec(clean)?.[0] ?? ''
    return letters.slice(0, MAX_NAME - [...extension].length).join('') + extension
}

// A body text of the mail: no name and no `attachment`
const isFile = (part: MessagePart) =>
    !part.type.startsWith('multipart/') &&
    (part.disposition === 'attachment' || Boolean(part.name) || !part.type.startsWith('text/'))

/**
 * False when the part list of a message says for sure that it has no HTML text: then no request asks for it. An empty
 * HTML part shows nothing, so the text shows in its place. With no list, only the server can tell.
 */
export function mayHaveHtml(parts: unknown): boolean {
    const known = partsOf(parts)
    if (known.length === 0) return true
    return known.some(
        part => part.type === 'text/html' && part.disposition !== 'attachment' && part.size > 0
    )
}

/** The files of a message, without the images that its body shows (`shown`, by part id). */
export function attachmentsOf(parts: unknown, shown: readonly string[]): Attachment[] {
    return partsOf(parts)
        .filter(part => isFile(part) && !shown.includes(part.id))
        .map(part => ({
            id: part.id,
            type: TYPE.test(part.type) ? part.type : 'application/octet-stream',
            name: safeName(part.name),
            size: part.size,
        }))
}

/** Of the parts that the images of the body name, those that load. The others stay in the files of the message. */
export function inlineToLoad(ids: readonly string[], parts: unknown): string[] {
    const known = new Map(partsOf(parts).map(part => [part.id, part]))
    const load: string[] = []
    let bytes = 0
    for (const id of ids) {
        const part = known.get(id)
        if (!part || !PICTURES.has(part.type) || bytes + part.size > MAX_INLINE_BYTES) continue
        bytes += part.size
        load.push(id)
        if (load.length === MAX_INLINE_IMAGES) break
    }
    return load
}

/** True when the app shows a file of this type itself: a picture or a PDF. Each other file is only for a download. */
export const hasPreview = (type: string) => PICTURES.has(type) || type === 'application/pdf'
