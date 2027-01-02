// Who `mailproto` refuses a part and the raw message: the app shows and saves a file only by these two routes. The level
// `none` refuses neither (G220).
import { newId, type Row } from '@ferrobase/client'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    startCoreServer,
    startWithJobs,
    type TestServer,
    testClients,
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    mail = await startMailServer(settings => startWithJobs(() => startCoreServer('test', settings)))
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
}, 120_000)

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

/** A member of a new shared mailbox with one message that has a file, and the addresses of its two reads. */
async function memberWithFile(name: string) {
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const person = await clients.signIn('member')
    const mailbox = newId()
    const membership = newId()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name })
    await insert(owner, 'mailproto/members', {
        id: membership,
        mailbox,
        user: person.id,
        role: 'member',
    })
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: name,
        domain: String(domain?.id),
        mailbox,
    })
    await deliver(mail.smtpPort, {
        from: 'ann@example.test',
        to: `${name}@example.test`,
        subject: 'A file',
        text: 'One file.',
        attachments: [{ name: 'a.txt', type: 'text/plain', content: 'The file.' }],
    })
    let message: Row | undefined
    await untilPasses(async () => {
        message = (await rows(person, 'mailproto/messages')).find(row => row.mailbox === mailbox)
        expect(message).toBeDefined()
    })
    const id = String(message?.id)
    const parts = message?.parts as { id: string; name?: string }[]
    const part = parts.find(each => each.name === 'a.txt')?.id
    const base = `/api/mailproto/messages/${id}`
    return { person, membership, id, addresses: [`${base}/parts/${part}`, `${base}/raw`] }
}

async function answers(person: SignedInClient, addresses: string[]) {
    const found: [number, unknown][] = []
    for (const address of addresses) {
        const response = await person.fetch(address)
        const body = response.ok
            ? (await response.text()) !== ''
            : (await response.json()).error.code
        found.push([response.status, body])
    }
    return found
}

const ALLOWED = [
    [200, true],
    [200, true],
]

test('a person who lost the membership gets no part and no raw message', async () => {
    const { person, membership, addresses } = await memberWithFile('left')
    expect(await answers(person, addresses)).toEqual(ALLOWED)

    await remove(owner, 'mailproto/members', membership)

    expect(await answers(person, addresses)).toEqual([
        [404, expect.any(String)],
        [404, expect.any(String)],
    ])
})

test('a message with a virus gives no part and no raw message', async () => {
    const { person, id, addresses } = await memberWithFile('blocked')
    expect(await answers(person, addresses)).toEqual(ALLOWED)
    // No part of this server finds a virus, so no function of it makes this verdict. The test writes the row with full
    // authority
    await mail.server.records.update('mailproto/messages', id, { verdict: 'virus' })

    expect(await answers(person, addresses)).toEqual([
        [403, 'mail_part_blocked'],
        [403, 'mail_part_blocked'],
    ])
})
