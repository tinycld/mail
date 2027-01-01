// `GET /api/mail/image`: a remote image of a mail through our server. The far servers of this test listen on the loopback
// address only. The test server gets `fetch.allowCidr` for 127.0.0.1 only, so each other address is refused as on a
// real server.
import { globSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    testClients,
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { IMAGE_PATH, remoteImageUrls } from '../shared/mail-html'
import { imageTokenOf } from '../tests/image-token'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver } from '../tests/smtp'

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
)
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'
const MiB = 1024 * 1024
const TO = 'pictures@example.test'
// In each URL of a far server, so that the test finds it in a log
const MARK = 'tracking-mark'

const log = serverLog()

interface Far {
    server: Server
    port: number
    /** The requests that came, by their path. */
    seen: IncomingMessage[]
}

/** Requests for `/hold/…` wait here until the test answers them. */
const held: ServerResponse[] = []
let mostHeld = 0

function answerFar(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://far')
    const [, , kind = '', argument = ''] = url.pathname.split('/')
    const send = (status: number, headers: Record<string, string>, body?: string | Buffer) => {
        response.writeHead(status, headers)
        response.end(body)
    }
    const png = { 'Content-Type': 'image/png' }
    if (kind === 'ok') {
        const extra = { 'Set-Cookie': 'far=1', 'X-Far': 'secret', 'Cache-Control': 'public' }
        return send(200, { ...png, ...extra }, PNG)
    }
    if (kind === 'text') return send(200, { 'Content-Type': 'text/html' }, '<script></script>')
    if (kind === 'svg') return send(200, { 'Content-Type': 'image/svg+xml' }, SVG)
    // A server that lies about the type of its bytes
    if (kind === 'liar') return send(200, png, SVG)
    if (kind === 'octet') return send(200, { 'Content-Type': 'application/octet-stream' }, PNG)
    if (kind === 'missing' || kind === 'flaky') return send(404, png, PNG)
    // The largest picture that the route gives
    if (kind === 'full') return send(200, png, Buffer.concat([PNG], 10 * MiB))
    const large = Buffer.concat([PNG, Buffer.alloc(10 * MiB)])
    if (kind === 'large')
        return send(200, { ...png, 'Content-Length': String(large.length) }, large)
    // No length: the server must count the bytes
    if (kind === 'chunked') {
        response.writeHead(200, png)
        response.write(large.subarray(0, MiB))
        return response.end(large.subarray(MiB))
    }
    if (kind === 'redirect') {
        const left = Number(argument)
        const to = left === 1 ? '../ok' : `../redirect/${left - 1}`
        return send(302, { Location: `${to}?${MARK}` })
    }
    if (kind === 'to') return send(302, { Location: url.searchParams.get('u') ?? '' })
    if (kind === 'hold') {
        held.push(response)
        mostHeld = Math.max(mostHeld, held.length)
        return
    }
    // A start of a picture, and no end
    if (kind === 'trickle') {
        response.writeHead(200, png)
        response.write(PNG)
        return
    }
    // `slow`: no answer
}

function listen(host: string, port = 0): Promise<Far> {
    const seen: IncomingMessage[] = []
    const server = createServer((request, response) => {
        seen.push(request)
        answerFar(request, response)
    })
    return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () =>
            resolve({ server, port: (server.address() as AddressInfo).port, seen })
        )
    })
}

let far: Far
/** Another port than the one that the settings permit. */
let otherPort: Far
/** The same port as `far`, on the IPv6 loopback address. */
let six: Far
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let admin: SignedInClient
let person: SignedInClient
let message: string
let mailbox: string

const farUrl = (path: string) => `http://127.0.0.1:${far.port}/f/${path}?${MARK}`

/** Each URL of the mail of this test, by a name for the test. */
function urlsOfTheMail() {
    const port = far.port
    const to = (target: string) => `${farUrl('to')}&u=${encodeURIComponent(target)}`
    const holds = Object.fromEntries(
        Array.from({ length: 12 }, (_, at) => [`hold${at}`, farUrl(`hold/${at}`)])
    )
    return {
        ok: `${farUrl('ok')}&a=1&b=2`,
        text: farUrl('text'),
        svg: farUrl('svg'),
        liar: farUrl('liar'),
        octet: farUrl('octet'),
        missing: farUrl('missing'),
        large: farUrl('large'),
        chunked: farUrl('chunked'),
        threeRedirects: farUrl('redirect/3'),
        fourRedirects: farUrl('redirect/4'),
        flaky: farUrl('flaky'),
        toPrivate: to(`http://[::1]:${port}/f/ok`),
        toOtherPort: to(`http://127.0.0.1:${otherPort.port}/f/ok`),
        toScheme: to('ftp://example.test/x'),
        toCredentials: to(`http://a:b@127.0.0.1:${port}/f/ok`),
        otherLoopback: `http://127.0.0.2:${port}/f/ok`,
        ipv6: `http://[::1]:${port}/f/ok`,
        mapped: `http://[::ffff:127.0.0.2]:${port}/f/ok`,
        zero: `http://0.0.0.0:${port}/f/ok`,
        decimal: `http://2130706434:${port}/f/ok`,
        octal: `http://0177.0.0.2:${port}/f/ok`,
        tenNet: 'http://10.0.0.1/f/ok',
        homeNet: 'http://192.168.0.1/f/ok',
        linkLocal: 'http://169.254.169.254/f/ok',
        otherPort: `http://127.0.0.1:${otherPort.port}/f/ok`,
        credentials: `http://a:b@127.0.0.1:${port}/f/ok`,
        slow: farUrl('slow'),
        trickle: farUrl('trickle'),
        ...holds,
    }
}

const attribute = (value: string) => value.replace(/&/g, '&amp;')

async function messageOf(client: SignedInClient, subject: string) {
    const found = (await rows(client, 'mailproto/messages')).find(row => row.subject === subject)
    if (!found) throw new Error(`no message with the subject ${subject}`)
    return String(found.id)
}

const tokenOf = imageTokenOf

const deliverHtml = (subject: string, html: string) =>
    deliver(mail.smtpPort, { from: 'sender@example.test', to: TO, subject, text: 'x', html })

const imagesFor = (urls: readonly string[]) =>
    urls.map(url => `<img src="${attribute(url)}">`).join('\r\n')

/** A statement on the database of the server of this test, for a state that no request can make. */
function inDatabase(sql: string, ...values: string[]) {
    const [path = ''] = globSync(join(log.directory, '*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return Number(database.prepare(sql).run(...values).changes)
    } finally {
        database.close()
    }
}

/** A request with no session, as an `img` element sends it. */
const picture = (token: string, url: string) =>
    mail.server.fetch(`${IMAGE_PATH}?${new URLSearchParams({ t: token, u: url })}`)

const statusOf = async (token: string, url: string) => (await picture(token, url)).status

async function newPerson() {
    const client = await clients.signIn('member')
    const row = { id: newId(), mailbox, user: client.id, role: 'reader' }
    await insert(admin, 'mailproto/members', row)
    return { client, row }
}

beforeAll(async () => {
    far = await listen('127.0.0.1')
    otherPort = await listen('127.0.0.1')
    six = await listen('::1', far.port)
    mail = await startMailServer(settings =>
        log.capture(() =>
            startCoreServer('test', {
                ...settings,
                'fetch.allowCidr': '127.0.0.1/32',
                'pkg.mail.imageProxyExtraPort': String(far.port),
            })
        )
    )
    clients = testClients(mail.server)
    admin = await clients.signIn('admin')
    // A shared mailbox of this test, which the admin owns
    mailbox = newId()
    await insert(admin, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'pictures' })
    await insert(admin, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: admin.id,
        role: 'owner',
    })
    const domain = (await rows(admin, 'mailproto/domains')).find(row => row.name === 'example.test')
    await insert(admin, 'mailproto/addresses', {
        id: newId(),
        local_part: 'pictures',
        domain: String(domain?.id),
        mailbox,
    })
    const images = Object.values(urlsOfTheMail())
        .map(url => `<img src="${attribute(url)}">`)
        .join('')
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: TO,
        subject: 'pictures',
        text: 'Pictures.',
        html: `<p>Pictures.</p>${images}`,
    })
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: TO,
        subject: 'another',
        text: 'Another.',
        html: '<p>No picture.</p>',
    })
    person = (await newPerson()).client
    message = await messageOf(person, 'pictures')
    // The first read makes the HTML of the message, as the screen does
    const html = await person.fetch(`/api/mailproto/messages/${message}/html`)
    expect(remoteImageUrls(await html.text())).toEqual(Object.values(urlsOfTheMail()))
})

afterAll(async () => {
    for (const response of held.splice(0)) response.destroy()
    clients?.close()
    await mail?.stop()
    log.remove()
    for (const each of [far, otherPort, six]) {
        each?.server.closeAllConnections()
        each?.server.close()
    }
})

test('a picture of the mail comes with its checked type and with no header of the far server', async () => {
    const token = await tokenOf(person, message)
    const answer = await picture(token, urlsOfTheMail().ok)
    expect(answer.status).toBe(200)
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(PNG)
    expect(Object.fromEntries(answer.headers)).toMatchObject({
        'content-type': 'image/png',
        'content-disposition': 'inline; filename="image.png"',
        'content-security-policy': "default-src 'none'",
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, max-age=600',
    })
    expect(answer.headers.get('set-cookie')).toBeNull()
    expect(answer.headers.get('x-far')).toBeNull()
    // An `img` of the sandboxed document has no origin, so this header must not stop it
    expect(answer.headers.get('cross-origin-resource-policy')).toBeNull()

    const sent = far.seen.at(-1)?.headers ?? {}
    expect(Object.keys(sent).sort()).toEqual(['accept', 'host', 'user-agent'])
    expect(sent['user-agent']).toBe('ferrobase')
})

test('the route takes only a token of this server for this message', async () => {
    const url = urlsOfTheMail().ok
    const token = await tokenOf(person, message)
    expect(await statusOf('', url)).toBe(403)
    expect(await statusOf(`${token}x`, url)).toBe(403)
    const other = await tokenOf(person, await messageOf(person, 'another'))
    expect(await statusOf(other, url)).toBe(404)
})

test('a URL that the message does not hold gets nothing', async () => {
    const token = await tokenOf(person, message)
    const before = far.seen.length
    for (const url of [`${farUrl('ok')}&a=1&b=3`, farUrl('ok'), '', 'http://127.0.0.1/']) {
        expect(await statusOf(token, url)).toBe(404)
    }
    expect(far.seen).toHaveLength(before)
})

test('no address that is not public is reached, in no form', async () => {
    const urls = urlsOfTheMail()
    const token = await tokenOf(person, message)
    const before = { far: far.seen.length, six: six.seen.length }
    for (const name of [
        'otherLoopback',
        'ipv6',
        'mapped',
        'zero',
        'decimal',
        'octal',
        'tenNet',
        'homeNet',
        'linkLocal',
    ] as const) {
        expect([name, await statusOf(token, urls[name])]).toEqual([name, 502])
    }
    expect(far.seen).toHaveLength(before.far)
    expect(six.seen).toHaveLength(before.six)
})

test('another port than 80 and 443, and a user name in the URL, are refused', async () => {
    const urls = urlsOfTheMail()
    const token = await tokenOf(person, message)
    const before = far.seen.length
    expect(await statusOf(token, urls.otherPort)).toBe(502)
    expect(await statusOf(token, urls.credentials)).toBe(502)
    expect(otherPort.seen).toHaveLength(0)
    expect(far.seen).toHaveLength(before)
})

test('three redirects pass and a fourth does not', async () => {
    const urls = urlsOfTheMail()
    const token = await tokenOf(person, message)
    expect(await statusOf(token, urls.threeRedirects)).toBe(200)
    const before = far.seen.length
    expect(await statusOf(token, urls.fourRedirects)).toBe(502)
    // The first request and three redirects, and not the fourth one
    expect(far.seen).toHaveLength(before + 4)
})

test.each([
    'toPrivate',
    'toOtherPort',
    'toScheme',
    'toCredentials',
] as const)('a redirect is checked as the first URL is: %s', async name => {
    const token = await tokenOf(person, message)
    const before = { far: far.seen.length, six: six.seen.length }
    expect(await statusOf(token, urlsOfTheMail()[name])).toBe(502)
    expect(far.seen).toHaveLength(before.far + 1)
    expect(six.seen).toHaveLength(before.six)
    expect(otherPort.seen).toHaveLength(0)
})

test.each([
    'text',
    'svg',
    'liar',
    'octet',
    'missing',
    'large',
    'chunked',
] as const)('an answer that is no picture of at most 10 MiB is refused: %s', async name => {
    const token = await tokenOf(person, message)
    const answer = await picture(token, urlsOfTheMail()[name])
    expect(answer.status).toBe(502)
    expect(answer.headers.get('content-type')).toContain('application/json')
})

test.each([
    'slow',
    'trickle',
] as const)('a far server that does not end its answer is given up after 8 seconds: %s', async name => {
    const token = await tokenOf(person, message)
    const start = Date.now()
    expect(await statusOf(token, urlsOfTheMail()[name])).toBe(502)
    const taken = Date.now() - start
    expect(taken).toBeGreaterThanOrEqual(7_500)
    expect(taken).toBeLessThan(12_000)
})

test('one user has 6 pictures at one time, and the route refuses the others at once', async () => {
    const urls = urlsOfTheMail() as Record<string, string>
    const token = await tokenOf(person, message)
    mostHeld = 0
    const refused: Response[] = []
    const times: number[] = []
    const answers = Array.from({ length: 12 }, async (_, at) => {
        const start = Date.now()
        const answer = await picture(token, urls[`hold${at}`] ?? '')
        if (answer.status === 429) {
            times.push(Date.now() - start)
            refused.push(answer)
        }
        return answer.status
    })
    // The refused ones have their answers while the others still hold their places
    await untilPasses(() => expect([held.length, refused.length]).toEqual([6, 6]))
    expect(refused.map(answer => answer.headers.get('retry-after'))).toEqual(Array(6).fill('1'))
    // With no wait for a place: the far server ends none of the held ones before this line
    expect(Math.max(...times)).toBeLessThan(3_000)

    // Another user has places of their own
    const { client } = await newPerson()
    const other = await tokenOf(client, message)
    expect(await statusOf(other, urls.ok ?? '')).toBe(200)

    for (const response of held.splice(0)) {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(PNG)
    }
    const statuses = await Promise.all(answers)
    expect(statuses.filter(status => status === 200)).toHaveLength(6)
    expect(mostHeld).toBe(6)
    // The places are free again
    expect(await statusOf(token, urls.ok ?? '')).toBe(200)
})

test('all users together have 12 pictures at one time', async () => {
    const urls = urlsOfTheMail() as Record<string, string>
    const tokensOfThree = await Promise.all(
        [1, 2, 3].map(async () => tokenOf((await newPerson()).client, message))
    )
    mostHeld = 0
    const statuses: number[] = []
    const answers = tokensOfThree.flatMap(token =>
        [0, 1, 2, 3, 4, 5].map(async at => {
            statuses.push(await statusOf(token, urls[`hold${at}`] ?? ''))
        })
    )
    await untilPasses(() => expect([held.length, statuses.length]).toEqual([12, 6]))
    expect(statuses).toEqual(Array(6).fill(429))

    for (const response of held.splice(0)) {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(PNG)
    }
    await Promise.all(answers)
    expect(statuses.filter(status => status === 200)).toHaveLength(12)
    expect(mostHeld).toBe(12)
})

test('a far address that gave no picture is not asked again for 30 seconds', async () => {
    const url = farUrl('flaky')
    const token = await tokenOf(person, message)
    const before = far.seen.length
    expect(await statusOf(token, url)).toBe(502)
    expect(await statusOf(token, url)).toBe(502)
    expect(far.seen).toHaveLength(before + 1)
    // Each user has a mark of their own: else the time of the answer tells that another person asked for the address
    const other = await tokenOf((await newPerson()).client, message)
    expect(await statusOf(other, url)).toBe(502)
    expect(far.seen).toHaveLength(before + 2)
    expect(await statusOf(other, url)).toBe(502)
    expect(far.seen).toHaveLength(before + 2)
    // A message that does not hold the URL learns nothing from the mark
    const without = await tokenOf(person, await messageOf(person, 'another'))
    expect(await statusOf(without, url)).toBe(404)
    await mail.server.clock.advance(31_000)
    expect(await statusOf(token, url)).toBe(502)
    expect(far.seen).toHaveLength(before + 3)
})

// A call can outlive its place, and then another call has it. A call that the server ends frees no place at all. Both
// leave a place that no call here frees: this test gives the six places of the user to other calls in the database
test('a call frees only its own place, and a place that nobody frees ends after its time', async () => {
    const urls = urlsOfTheMail() as Record<string, string>
    const { client } = await newPerson()
    const token = await tokenOf(client, message)
    const answers = Array.from({ length: 6 }, (_, at) => statusOf(token, urls[`hold${at}`] ?? ''))
    await untilPasses(() => expect(held.length).toBe(6))
    const sql = `UPDATE _kv SET value = '"another"' WHERE key LIKE ?`
    expect(inDatabase(sql, `image:user:${client.id}:%`)).toBe(6)
    for (const response of held.splice(0)) {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(PNG)
    }
    expect(await Promise.all(answers)).toEqual(Array(6).fill(200))
    expect(await statusOf(token, urls.ok ?? '')).toBe(429)
    await mail.server.clock.advance(13_000)
    expect(await statusOf(token, urls.ok ?? '')).toBe(200)
})

test('a person who left the mailbox gets no picture with a token that is still valid', async () => {
    const { client, row } = await newPerson()
    const token = await tokenOf(client, message)
    const url = urlsOfTheMail().ok
    expect(await statusOf(token, url)).toBe(200)
    await remove(admin, 'mailproto/members', row.id)
    const before = far.seen.length
    expect(await statusOf(token, url)).toBe(404)
    expect(far.seen).toHaveLength(before)
    await expect(tokenOf(client, message)).rejects.toMatchObject({ reason: 'not_found' })
})

test('a disabled person gets no picture', async () => {
    const { client } = await newPerson()
    const token = await tokenOf(client, message)
    const answer = await admin.fetch(`/api/auth/admin/users/${client.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: true }),
    })
    expect(answer.ok).toBe(true)
    expect(await statusOf(token, urlsOfTheMail().ok)).toBe(404)
})

async function setMailAccess(client: SignedInClient, access: 'full' | 'readonly' | 'none') {
    const row = { id: newId(), user: client.id, pkg: 'mail', access }
    await insert(admin, 'core/org_pkg_access', row)
    return row.id
}

test('a person with no access to Mail gets no token and no picture', async () => {
    const { client } = await newPerson()
    const token = await tokenOf(client, message)
    await setMailAccess(client, 'none')
    const before = far.seen.length
    expect(await statusOf(token, urlsOfTheMail().ok)).toBe(404)
    expect(far.seen).toHaveLength(before)
    await expect(tokenOf(client, message)).rejects.toMatchObject({ reason: 'package_no_access' })
})

test('a person who can only read Mail sees a picture', async () => {
    const { client } = await newPerson()
    await setMailAccess(client, 'readonly')
    const token = await tokenOf(client, message)
    expect(await statusOf(token, urlsOfTheMail().ok)).toBe(200)
})

const askToken = (client: SignedInClient, id: string) =>
    client.connection.call('mail.imageToken', { message: id })

// The delete keeps the row of `users` and the row of the member
test('a deleted user gets no picture', async () => {
    const { client } = await newPerson()
    const token = await tokenOf(client, message)
    client.connection.close()
    const answer = await admin.fetch(`/api/auth/admin/users/${client.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
    })
    expect(answer.ok).toBe(true)
    const before = far.seen.length
    expect(await statusOf(token, urlsOfTheMail().ok)).toBe(404)
    expect(far.seen).toHaveLength(before)
    expect((await client.fetch('/api/auth/me')).status).toBe(401)
})

// A guest has no access to Mail with no row of the level. With a row, `mailproto` still gives a guest no message
test('a guest with a member row of the mailbox gets no picture', async () => {
    const { client } = await newPerson()
    const token = await tokenOf(client, message)
    const answer = await admin.fetch(`/api/auth/admin/users/${client.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'guest' }),
    })
    expect(answer.ok, await answer.text()).toBe(true)
    const before = far.seen.length
    expect(await statusOf(token, urlsOfTheMail().ok)).toBe(404)

    const guest = await clients.signIn('guest')
    const row = { id: newId(), mailbox, user: guest.id, role: 'reader' }
    await insert(admin, 'mailproto/members', row)
    const refused = { reason: 'package_no_access' }
    await expect(askToken(guest, message)).rejects.toMatchObject(refused)
    await setMailAccess(guest, 'full')
    await expect(askToken(guest, message)).rejects.toMatchObject({ reason: 'not_found' })
    expect(far.seen).toHaveLength(before)
})

test('a message with a virus gets no picture and no token', async () => {
    const url = `${farUrl('ok')}&of=virus`
    await deliverHtml('virus', imagesFor([url]))
    const id = await messageOf(person, 'virus')
    const token = await tokenOf(person, id)
    expect(await statusOf(token, url)).toBe(200)
    // The verdict of a filter, which this server has none of
    const sql = "UPDATE mailproto_messages SET verdict = 'virus' WHERE id = ?"
    expect(inDatabase(sql, id)).toBe(1)
    const before = far.seen.length
    expect(await statusOf(token, url)).toBe(404)
    expect(far.seen).toHaveLength(before)
    await expect(askToken(person, id)).rejects.toMatchObject({ reason: 'not_found' })
})

// The scan of the route and the screen read each `<` of a tag as the start of a tag
test('the HTML of the server has each `<` of a text and of a value as `&lt;`', async () => {
    const inValue = '&lt;img data-src=x&gt; a&lt;b'
    const source =
        `<p title="${inValue}">a &lt; b &lt;img data-src="x"&gt; c<d</p>` +
        `<a href="https://example.test/?q=<b>" title='<c>'>link</a>` +
        `<img alt="${inValue}" title="<e>" src="https://example.test/<f>.png?a=<g>">`
    await deliverHtml('angles', source)
    const id = await messageOf(person, 'angles')
    const html = await (await person.fetch(`/api/mailproto/messages/${id}/html`)).text()
    // Each `<` that stays starts a tag of the mail
    const value = '&lt;img data-src=x&gt; a&lt;b'
    expect(html).toBe(
        `<p title="${value}">a &lt; b &lt;img data-src="x"&gt; c` +
            '<a href="https://example.test/?q=&lt;b&gt;" title="&lt;c&gt;" rel="noopener noreferrer">link</a>' +
            `<img alt="${value}" title="&lt;e&gt;" data-src="https://example.test/&lt;f&gt;.png?a=&lt;g&gt;"></p>`
    )
})

test('a token of one message gets no picture of another message', async () => {
    const url = `${farUrl('ok')}&of=second`
    await deliverHtml('second', imagesFor([url]))
    const second = await messageOf(person, 'second')
    expect(await statusOf(await tokenOf(person, second), url)).toBe(200)
    expect(await statusOf(await tokenOf(person, message), url)).toBe(404)
    expect(await statusOf(await tokenOf(person, second), urlsOfTheMail().ok)).toBe(404)
})

test('a message whose HTML is not stored yet gets no token', async () => {
    await deliverHtml('unread', imagesFor([farUrl('ok')]))
    const id = await messageOf(person, 'unread')
    await expect(person.connection.call('mail.imageToken', { message: id })).rejects.toMatchObject({
        reason: 'body_not_ready',
    })
})

test('a token with no stored set of addresses is refused', async () => {
    const token = await tokenOf(person, message)
    expect(inDatabase("DELETE FROM _kv WHERE key LIKE 'image:set:%'")).toBeGreaterThan(0)
    const before = far.seen.length
    expect(await statusOf(token, urlsOfTheMail().ok)).toBe(403)
    expect(far.seen).toHaveLength(before)
})

// A call that reads the whole HTML runs out of memory, and a dead call keeps its place: then the next ones get 429
test('each picture of a mail with a large HTML comes, one after the other', async () => {
    const urls = [1, 2, 3].map(at => `${farUrl('ok')}&large=${at}`)
    const [first = '', middle = '', last = ''] = urls.map(url => imagesFor([url]))
    const text = '<div><p align="left">Zeile für <b>Zeile</b> € 😀</p></div>\r\n'.repeat(20_000)
    await deliverHtml('large html', `${first}${text}${middle}${text}${last}`)
    const token = await tokenOf(person, await messageOf(person, 'large html'))
    const statuses: number[] = []
    for (const url of [...urls, ...urls, ...urls]) statuses.push(await statusOf(token, url))
    expect(statuses).toEqual(Array(9).fill(200))
})

// One value of some MiB, as a picture that is in the mail: no call can hold it two times
test.each([
    [
        'a data: picture',
        `<img src="data:image/png;base64,${`${'A'.repeat(76)}\r\n`.repeat(50_000)}">`,
    ],
    ['a long title', `<p title='${'"'.repeat(3 * MiB)}'>x</p>`],
] as const)('a mail with %s of some MiB still has its remote pictures', async (name, long) => {
    const url = `${farUrl('ok')}&long=${encodeURIComponent(name)}`
    await deliverHtml(name, `${long}${imagesFor([url])}`)
    const token = await tokenOf(person, await messageOf(person, name))
    expect(await statusOf(token, url)).toBe(200)
})

// The parts of the file end somewhere in these long runs, and then a part starts with a U+FEFF
test('an address with U+FEFF has its picture, also at the start of a part of the file', async () => {
    const urls = Array.from(
        { length: 100 },
        (_, at) => `${farUrl('ok')}&bom=${at}&x=${'\uFEFF'.repeat(1_000)}`
    )
    await deliverHtml('bom', imagesFor(urls))
    const token = await tokenOf(person, await messageOf(person, 'bom'))
    const statuses: number[] = []
    for (const url of urls) statuses.push(await statusOf(token, url))
    expect(statuses).toEqual(Array(100).fill(200))
})

test('the first 900 addresses of a mail have a picture, and no later one', async () => {
    const urls = Array.from({ length: 901 }, (_, at) => `${farUrl('ok')}&many=${at}`)
    // Each one two times: the bound counts addresses and not images
    await deliverHtml('many', imagesFor(urls.flatMap(url => [url, url])))
    const token = await tokenOf(person, await messageOf(person, 'many'))
    expect(await statusOf(token, urls[899] ?? '')).toBe(200)
    expect(await statusOf(token, urls[900] ?? '')).toBe(404)
})

test('all places at one time can hold a picture of 10 MiB', async () => {
    const urls = Array.from({ length: 6 }, (_, at) => `${farUrl('full')}&n=${at}`)
    await deliverHtml('full', imagesFor(urls))
    const tokensOfTwo = await Promise.all(
        [1, 2].map(async () => {
            const { client } = await newPerson()
            return tokenOf(client, await messageOf(client, 'full'))
        })
    )
    const sizes = await Promise.all(
        tokensOfTwo.flatMap(token =>
            urls.map(async url => {
                const answer = await picture(token, url)
                return [answer.status, (await answer.arrayBuffer()).byteLength]
            })
        )
    )
    expect(sizes).toEqual(Array(12).fill([200, 10 * MiB]))
})

test('no line of the log has the URL of a picture', () => {
    expect(log.read()).toContain('package_state')
    expect(log.read()).not.toContain(MARK)
})

// The last test: it moves the clock past the end of the sessions
test('a token ends after 10 minutes', async () => {
    const url = urlsOfTheMail().ok
    const token = await tokenOf(person, message)
    await mail.server.clock.advance(9 * 60_000)
    expect(await statusOf(token, url)).toBe(200)
    await mail.server.clock.advance(2 * 60_000)
    expect(await statusOf(token, url)).toBe(403)
})
