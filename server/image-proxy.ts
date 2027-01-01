// A remote image of a mail comes through our server, so the sender sees the server and not the reader. The URL is from
// a mail that anybody can send, so the route gives only a raster image of a public address, to a person who reads the
// message at this moment. No line of the log has a URL: a URL of a mail can name its reader.
//
// An `img` element sends no bearer, so the address of a picture has a signed token for one user and one message.
//
// `fetch` of the server refuses each address that is not public, at the connect and at each redirect, so a name that
// resolves to a private address is refused too. This route adds the ports, the redirect count, the size and the type.
import { type AdminDb, config, files, kv, reject, routes, rpc, tokens } from 'ferrobase:server'
import { packageAccessOf } from '@tinycld/core/server/pkgaccess'
// By the name of the package: the screen imports this file too, and a relative import would make it server code
import { remoteImageReader } from '@tinycld/mail/shared/mail-html'
import { z } from 'zod'
import { permitted } from './image-url'

const PURPOSE = 'mail.image'
const TOKEN_MS = 10 * 60_000
const MOST_BYTES = 10 * 1024 * 1024
const MOST_REDIRECTS = 3
const FETCH_MS = 8_000

// The pictures at one time. Each one holds its bytes and one of the route calls of the server, which all users and all
// routes share: about 18 with one thread. So all users together stay below that. A browser asks one server for at most 6
// things at one time over HTTP/1.1
const USER_PLACES = 6
const ALL_PLACES = 12
// A call that the server ends (no memory, no time) frees no place, so a place ends by itself: a little after the longest
// work of a call, which is `FETCH_MS`. The route cannot see that a client went away (`request.signal` of a route never
// aborts), so the place of such a request stays until the far request ends
const PLACE_MS = FETCH_MS + 4_000
// An address that gave no picture is not asked again for this time, so it takes no place for `FETCH_MS` each time
const DEAD_MS = 30_000

// The addresses of a message are kept as hashes, longer than the token that needs them
const SET_MS = TOKEN_MS + 60_000
// A value of `kv` has at most 64 KiB, and a hash takes 67 bytes of it. A picture with a later address does not load
const MOST_URLS = 900

const imageArgs = z.object({ message: z.string().min(1).max(64) })

/** The hash of a URL: a URL of a mail can name its reader, so `kv` has no URL. */
async function hashOf(url: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', await new Blob([url]).arrayBuffer())
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

const setKey = (user: string, message: string) => `image:set:${user}:${message}`

/** The message when the user reads its pictures now, else null. */
async function readable(db: AdminDb, user: string, message: string) {
    const row = await db.get('users', user, { fields: ['role', 'disabled'] })
    if (row?.disabled !== false) return null
    // The read rules of `mailproto` do not know the level of a person in Mail
    if ((await packageAccessOf(db, { id: user }, 'mail')) === 'none') return null
    const found = await db
        .as({ id: user, role: row.role ?? '' })
        .get('mailproto/messages', message, { fields: ['html', 'verdict'] })
    // `mailproto` gives no part of a message with a virus
    return found && found.verdict !== 'virus' ? found : null
}

/**
 * The hashes of the first `MOST_URLS` remote images of the HTML file. The file can be many MiB, more than the memory of a
 * call as one text, so it is read in parts.
 */
async function hashesOf(file: string): Promise<string[]> {
    const { body } = await files.get(file)
    const reader = body.getReader()
    const images = remoteImageReader()
    const hashes = new Set<string>()
    const add = async (urls: string[]) => {
        for (const url of urls) {
            if (hashes.size >= MOST_URLS) return
            hashes.add(await hashOf(url))
        }
    }
    let next = await reader.read()
    while (!next.done && hashes.size < MOST_URLS) {
        await add(images.push(next.value))
        next = await reader.read()
    }
    if (next.done) await add(images.end())
    else await reader.cancel()
    return [...hashes]
}

// One read of the HTML for all pictures of an open message: the route reads no HTML
rpc.define('mail.imageToken', async (args: { message: string }, ctx) => {
    if ((await packageAccessOf(ctx.admin.db, ctx.user, 'mail')) === 'none') {
        throw reject('package_no_access', 'You have no access to Mail.')
    }
    const { success, data } = imageArgs.safeParse(args)
    const message = success ? await readable(ctx.admin.db, ctx.user.id, data.message) : null
    if (!success || !message) throw reject('not_found', 'This message is not here.')
    // `mailproto` stores the HTML when a client reads it
    if (!message.html) throw reject('body_not_ready', 'This message is not ready. Open it again.')
    await kv.set(setKey(ctx.user.id, data.message), await hashesOf(message.html), { ttl: SET_MS })
    const token = await tokens.sign({
        purpose: PURPOSE,
        subject: ctx.user.id,
        data: { message: data.message },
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

const extraPort = () => Number(config.get('imageProxyExtraPort'))

/** One of the `count` places of `name` for the call `call`, or null when all are taken. */
async function takeOne(name: string, count: number, call: string): Promise<string | null> {
    for (let place = 0; place < count; place += 1) {
        const key = `image:${name}:${place}`
        if (await kv.set(key, call, { ifAbsent: true, ttl: PLACE_MS })) return key
    }
    return null
}

// A call that outlives its place must not free the one that another call has now. `kv` has no delete of one value, so the
// place can end between the read and the delete: only in the moment of that one step, at the end of its time
async function free(key: string, call: string) {
    if ((await kv.get(key)) === call) await kv.delete(key)
}

/**
 * A place of the user and one of all users, or null when one of them has none. No wait: a request that waits holds a route
 * call, so a few users could stop the routes of all users.
 */
async function takePlaces(user: string): Promise<(() => Promise<unknown>) | null> {
    const call = crypto.randomUUID()
    const own = await takeOne(`user:${user}`, USER_PLACES, call)
    if (!own) return null
    const shared = await takeOne('all', ALL_PLACES, call)
    if (shared) return () => Promise.all([free(own, call), free(shared, call)])
    await free(own, call)
    return null
}

const busy = () =>
    Response.json(
        { error: { code: 'too_many_pictures' } },
        { status: 429, headers: { 'retry-after': '1' } }
    )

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
        address = next === null ? null : permitted(next, extraPort(), address)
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

/** The picture of the far address, or null. */
async function fetched(target: string): Promise<Response | null> {
    try {
        const answer = await farAnswer(target)
        return answer && (await pictureFrom(answer))
    } catch {
        // No line in the log: the error of `fetch` names the host
        return null
    }
}

// Call it only after the checks of the route: else the time of an answer would tell which addresses other people asked for
async function picture(user: string, url: string): Promise<Response> {
    const target = permitted(url, extraPort())
    if (target === null) return failed()
    // A mark of each user: else the time of an answer would tell that another person asked for the same address
    const mark = `image:dead:${user}:${await hashOf(url)}`
    if (await kv.get(mark)) return failed()
    const found = await fetched(target)
    if (found) return found
    await kv.set(mark, true, { ttl: DEAD_MS })
    return failed()
}

// `IMAGE_PATH` of `shared/mail-html`: a route path starts after `/api/mail`
routes.get(
    '/image',
    // No session: the token names the user, and `readable` reads with the rules of that user
    async (request, ctx) => {
        const query = new URL(request.url).searchParams
        const claim = await claimFrom(query.get('t') ?? '')
        if (!claim) return refusal(403, 'bad_token')
        const url = query.get('u') ?? ''
        const freePlaces = await takePlaces(claim.user)
        // Before this line, only the check of the token: a request with no place costs the server nearly nothing
        if (!freePlaces) return busy()
        try {
            // At each picture: a person who left the mailbox gets nothing with a token that is still valid
            if (!(await readable(ctx.admin.db, claim.user, claim.message))) {
                return refusal(404, 'not_found')
            }
            const hashes = await kv.get<string[]>(setKey(claim.user, claim.message))
            // A token with no set is no better than an old token
            if (!hashes) return refusal(403, 'bad_token')
            if (!hashes.includes(await hashOf(url))) return refusal(404, 'not_found')
            return await picture(claim.user, url)
        } finally {
            await freePlaces()
        }
    },
    { public: true }
)
