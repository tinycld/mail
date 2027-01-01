// The body of a message as the screen shows it: the HTML of `mailproto`, with an address on each image that can load.

import { logFailure } from '@tinycld/core/client/lib/errors'
import type { ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { refusalCodeOf, refusalOf } from '@tinycld/core/client/lib/server-fetch'
import { inlineToLoad } from '../shared/attachments'
import { imageAddress, inlinePartIds, remoteImageUrls, rewriteImages } from '../shared/mail-html'

export interface Body {
    /** Null for a message with no HTML: it has its text only. */
    html: string | null
    /** The ids of the parts that the images of the HTML show. */
    shown: string[]
}

const FAILED = 'The message did not load.'

export const partAddress = (message: string, part: string) =>
    `/api/mailproto/messages/${message}/parts/${part}`

export const dataUrlOf = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('the bytes of a picture did not read'))
        reader.readAsDataURL(blob)
    })

interface Source {
    id: string
    parts: unknown
    serverFetch: ServerFetch
    /** A new token for the remote images of this message. */
    imageToken: () => Promise<string>
    signal: AbortSignal
}

/** The images of the body with a part. One that does not load stays in the files of the message. */
async function inlineImages(ids: string[], { id, serverFetch, signal }: Source) {
    const loaded = await Promise.all(
        ids.map(async part => {
            const response = await serverFetch(partAddress(id, part), { signal })
            if (!response.ok) {
                logFailure('mail.body', await refusalOf(response, FAILED))
                return null
            }
            return [part, await dataUrlOf(await response.blob())] as const
        })
    )
    return new Map(loaded.filter(each => each !== null))
}

export async function loadBody(source: Source): Promise<Body> {
    const { id, parts, serverFetch, imageToken, signal } = source
    const response = await serverFetch(`/api/mailproto/messages/${id}/html`, { signal })
    if (response.status === 404 && (await refusalCodeOf(response)) === 'mail_no_html') {
        return { html: null, shown: [] }
    }
    if (!response.ok) throw await refusalOf(response, FAILED)
    const html = await response.text()
    const token = remoteImageUrls(html).length > 0 ? await imageToken() : ''
    const inline = await inlineImages(inlineToLoad(inlinePartIds(html, id), parts), source)
    const rewritten = rewriteImages(html, image => {
        if (image.kind === 'remote') return imageAddress(token, image.url)
        return image.message === id ? (inline.get(image.part) ?? null) : null
    })
    return { html: rewritten, shown: [...inline.keys()] }
}
