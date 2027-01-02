// What `mailproto` of the pin does, where the screens and the server code of this package depend on it. No code of this
// package is under test here: a pin that changes one of these turns this red, and not a screen
import { newId } from '@ferrobase/client'
import {
    insert,
    rows,
    type SignedInClient,
    startCoreServer,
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
    mail = await startMailServer(settings => startCoreServer('test', settings))
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

/** A shared mailbox of the owner with one address. */
async function shared(local: string) {
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const id = newId()
    await insert(owner, 'mailproto/mailboxes', { id, kind: 'shared', name: local })
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox: id,
        user: owner.id,
        role: 'owner',
    })
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain: String(domain?.id),
        mailbox: id,
    })
    return { id, address: `${local}@example.test` }
}

test('a thread row has the subject of its newest message, and each sender with the name', async () => {
    const box = await shared('names')
    const first = `<first-${box.id}@example.test>`
    await deliver(mail.smtpPort, {
        from: 'ann@example.test',
        to: box.address,
        subject: 'Invoice for March',
        text: 'One.',
        headers: { From: 'Ann Lee <ann@example.test>', 'Message-ID': first },
    })
    await deliver(mail.smtpPort, {
        from: 'bo@example.test',
        to: box.address,
        subject: 'Re: Invoice for March',
        text: 'Two.',
        headers: { 'In-Reply-To': first, References: first },
    })

    await untilPasses(async () => {
        const threads = (await rows(owner, 'mailproto/threads')).filter(
            row => row.mailbox === box.id
        )
        expect(threads).toHaveLength(1)
        expect(threads[0]).toMatchObject({
            latest_subject: 'Re: Invoice for March',
            senders: expect.arrayContaining([
                { address: 'ann@example.test', name: 'Ann Lee' },
                expect.objectContaining({ address: 'bo@example.test' }),
            ]),
        })
    })
})
