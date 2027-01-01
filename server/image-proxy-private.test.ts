// `GET /api/mail/image` with no `fetch.allowCidr`, as a server has by default: a name that resolves to a private address
// gets no request. `image-proxy.test.ts` opens 127.0.0.1, so it cannot show this.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { newId } from '@ferrobase/client'
import {
    insert,
    rows,
    startCoreServer,
    type TestServer,
    testClients,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { IMAGE_PATH } from '../shared/mail-html'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

let requests = 0
const far = createServer((_, response) => {
    requests += 1
    response.end()
})
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let token: string
let urls: string[]

beforeAll(async () => {
    await new Promise<void>(resolve => far.listen(0, '127.0.0.1', resolve))
    const { port } = far.address() as AddressInfo
    urls = [`http://localhost:${port}/a.png`, `http://127.0.0.1:${port}/a.png`]
    mail = await startMailServer(settings =>
        startCoreServer('test', { ...settings, 'pkg.mail.imageProxyExtraPort': String(port) })
    )
    clients = testClients(mail.server)
    const admin = await clients.signIn('admin')
    const mailbox = newId()
    await insert(admin, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'private' })
    await insert(admin, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: admin.id,
        role: 'owner',
    })
    const domain = (await rows(admin, 'mailproto/domains')).find(row => row.name === 'example.test')
    await insert(admin, 'mailproto/addresses', {
        id: newId(),
        local_part: 'private',
        domain: String(domain?.id),
        mailbox,
    })
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: 'private@example.test',
        subject: 'private',
        text: 'Private.',
        html: urls.map(url => `<img src="${url}">`).join(''),
    })
    const message = (await rows(admin, 'mailproto/messages')).find(row => row.subject === 'private')
    const id = String(message?.id)
    await admin.fetch(`/api/mailproto/messages/${id}/html`)
    const answer = await admin.connection.call('mail.imageToken', { message: id })
    token = (answer as { token: string }).token
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    far.close()
})

test('a name and an address that are not public get no request', async () => {
    for (const url of urls) {
        const query = new URLSearchParams({ t: token, u: url })
        const answer = await mail.server.fetch(`${IMAGE_PATH}?${query}`)
        expect([url, answer.status]).toEqual([url, 502])
    }
    expect(requests).toBe(0)
})
