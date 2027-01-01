// A remote image of a mail comes through our server, so the sender sees the server and not the reader. The URL is from
// a mail that anybody can send, so the route gives only a raster image of a public address, to a person who reads the
// message at this moment. No line of the log has a URL: a URL of a mail can name its reader.
//
// An `img` element sends no bearer, so the address of a picture has a signed token for one user and one message.
//
// `fetch` of the server refuses each address that is not public, at the connect and at each redirect, so a name that
// resolves to a private address is refused too. This route adds the ports, the redirect count, the size and the type.
import { type AdminDb, config, files, kv, reject, routes, rpc, tokens } from 'ferrobase:server'
// By the name of the package: the screen imports this file too, and a relative import would make it server code
import { remoteImageUrls } from '@tinycld/mail/shared/mail-html'
import { z } from 'zod'

const PURPOSE = 'mail.image'
const TOKEN_MS = 10 * 60_000
const MOST_BYTES = 10 * 1024 * 1024
const MOST_REDIRECTS = 3
const FETCH_MS = 15_000

// The pictures that one user has at one time. Each one holds its bytes and a call of the server
const PLACES = 8
const PLACE_MS = 30_000
const PLACE_WAIT_MS = 200
const PLACE_TRIES = 25

const imageArgs = z.object({ message: z.string().min(1).max(64) })

rpc.define('mail.imageToken', async (args: { message: string }, ctx) => {
    const { success, data } = imageArgs.safeParse(args)
    // The read rule of `mailproto` says who reads the message
    const message = success
        ? await ctx.db.get('mailproto/messages', data.message, { fields: ['mailbox'] })
        : null
    if (!message) throw reject('not_found', 'This message is not here.')
    const token = await tokens.sign({
        purpose: PURPOSE,
        subject: ctx.user.id,
        data: { message: message.id },
        ttl: TOKEN_MS,
    })
    return { token }
})

const refusal = (status: number, code: string) => Response.json({ error: { code } }, { status })

const claimOf = z.object({ subject: z.string(), data: z.object({ message: z.string() }) })

/** The user and the message of the token, or null for a token that is not valid any more. */
async function claimFrom(token: string) {
    try {
        const { subject, data } = claimOf.parse(await tokens.verify(token, { purpose: PURPOSE }))
        return { user: subject, message: data.message }
    } catch (error) {
        const { code } = error as { code?: string }
        if (code === 'invalid_token' || code === 'token_expired') return null
        throw error
    }
}

/**
 * The URL when this server may ask for it: http or https, no user name, and the port of the web. Its host is checked by
 * `fetch`.
 */
function permitted(text: string, base?: string): string | null {
    if (!URL.canParse(text, base)) return null
    const url = new URL(text, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username !== '' || url.password !== '') return null
    const ports = ['', '80', '443', String(config.get('imageProxyExtraPort'))]
    return ports.includes(url.port) ? url.href : null
}

/** True when the message has this URL as a remote image, and the user of the token reads the message now. */
async function holds(
    db: AdminDb,
    claim: { user: string; message: string },
    url: string
): Promise<boolean> {
    const user = await db.get('users', claim.user, { fields: ['role', 'disabled'] })
    if (user?.disabled !== false) return false
    const message = await db
        .as({ id: claim.user, role: user.role ?? '' })
        .get('mailproto/messages', claim.message, { fields: ['html', 'verdict'] })
    // `mailproto` gives no part of a message with a virus
    if (!message?.html || message.verdict === 'virus') return false
    const file = await files.get(message.html)
    const html = await new Response(file.body).text()
    return remoteImageUrls(html).includes(url)
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** One of the places of the user, or null when all stay taken. A place that nobody frees ends after `PLACE_MS`. */
async function takePlace(user: string): Promise<string | null> {
    for (let attempt = 0; attempt < PLACE_TRIES; attempt += 1) {
        for (let place = 0; place < PLACES; place += 1) {
            const key = `image:${user}:${place}`
            if (await kv.set(key, true, { ifAbsent: true, ttl: PLACE_MS })) return key
        }
        await pause(PLACE_WAIT_MS)
    }
    return null
}

const REDIRECTS = [301, 302, 303, 307, 308]

/** The answer of the far server after its redirects, or null. `fetch` sends no cookie and no referrer. */
async function farAnswer(url: string): Promise<Response | null> {
    const signal = AbortSignal.timeout(FETCH_MS)
    let address: string | null = url
    for (let hop = 0; address !== null && hop <= MOST_REDIRECTS; hop += 1) {
        const answer: Response = await fetch(address, {
            redirect: 'manual',
            headers: { accept: 'image/*' },
            signal,
        })
        if (!REDIRECTS.includes(answer.status)) return answer
        await answer.body?.cancel()
        const next = answer.headers.get('location')
        address = next === null ? null : permitted(next, address)
    }
    return null
}

// The type of the first bytes, so that no text passes as an image. SVG is not here: it is a document with scripts
const TYPES = [
    { type: 'image/png', extension: 'png', at: 0, bytes: '\x89PNG\r\n\x1a\n' },
    { type: 'image/jpeg', extension: 'jpg', at: 0, bytes: '\xff\xd8\xff' },
    { type: 'image/gif', extension: 'gif', at: 0, bytes: 'GIF8' },
    { type: 'image/webp', extension: 'webp', at: 8, bytes: 'WEBP' },
    { type: 'image/avif', extension: 'avif', at: 4, bytes: 'ftypavif' },
    { type: 'image/bmp', extension: 'bmp', at: 0, bytes: 'BM' },
    { type: 'image/x-icon', extension: 'ico', at: 0, bytes: '\x00\x00\x01\x00' },
]

const typeOf = (start: Uint8Array) =>
    TYPES.find(({ at, bytes }) =>
        Array.from(bytes).every((byte, index) => start[at + index] === byte.charCodeAt(0))
    )

/** The chunks of the body, or null when it has more than 10 MiB. */
async function read(body: ReadableStream<Uint8Array>): Promise<Uint8Array[] | null> {
    const chunks: Uint8Array[] = []
    let size = 0
    const reader = body.getReader()
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
        size += next.value.byteLength
        if (size > MOST_BYTES) {
            await reader.cancel()
            return null
        }
        chunks.push(next.value)
    }
    return chunks
}

const startOf = (chunks: Uint8Array[]) => {
    const start: number[] = []
    for (const chunk of chunks) {
        if (start.length >= 16) break
        start.push(...chunk.subarray(0, 16 - start.length))
    }
    return Uint8Array.from(start)
}

/** Our own answer with the bytes of the far one: no header of the far server goes on. */
async function pictureFrom(answer: Response): Promise<Response | null> {
    const declared = answer.headers.get('content-type')?.toLowerCase() ?? ''
    const isImage = declared.startsWith('image/') && !declared.startsWith('image/svg')
    const length = Number(answer.headers.get('content-length') ?? 0)
    if (answer.status !== 200 || !isImage || length > MOST_BYTES || !answer.body) {
        await answer.body?.cancel()
        return null
    }
    const chunks = await read(answer.body)
    const found = chunks && typeOf(startOf(chunks))
    if (!chunks || !found) return null
    const body = new ReadableStream<Uint8Array>({
        pull(controller) {
            const chunk = chunks.shift()
            if (chunk) controller.enqueue(chunk)
            else controller.close()
        },
    })
    return new Response(body, {
        headers: {
            'content-type': found.type,
            'content-disposition': `inline; filename="image.${found.extension}"`,
            'content-security-policy': "default-src 'none'",
            'x-content-type-options': 'nosniff',
            'cache-control': 'private, max-age=600',
        },
    })
}

// One answer for each failure of the far side: the cause would tell which inside names exist
const failed = () => refusal(502, 'image_not_loaded')

async function picture(url: string): Promise<Response> {
    const target = permitted(url)
    if (target === null) return failed()
    try {
        const answer = await farAnswer(target)
        return (answer && (await pictureFrom(answer))) || failed()
    } catch {
        // No line in the log: the error of `fetch` names the host
        return failed()
    }
}

// `IMAGE_PATH` of `shared/mail-html`: a route path starts after `/api/mail`
routes.get(
    '/image',
    // No session: the token names the user, and `holds` reads with the rules of that user
    async (request, ctx) => {
        const query = new URL(request.url).searchParams
        const claim = await claimFrom(query.get('t') ?? '')
        if (!claim) return refusal(403, 'bad_token')
        const url = query.get('u') ?? ''
        const place = await takePlace(claim.user)
        if (!place) return refusal(429, 'too_many_pictures')
        try {
            // At each picture: a person who left the mailbox gets nothing with a token that is still valid
            if (!(await holds(ctx.admin.db, claim, url))) return refusal(404, 'not_found')
            return await picture(url)
        } finally {
            await kv.delete(place)
        }
    },
    { public: true }
)
