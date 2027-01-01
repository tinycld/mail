// A mail comes in by SMTP: `mailproto` is active, its listener answers, and the mail is in `mailproto/messages`.
import { type Connection, connect } from '@ferrobase/client'
import { rows, startCoreServer, type TestServer } from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

let mail: MailServer<TestServer>
let connection: Connection
/** The seeded user, a member of the shared mailbox `support`. */
let member: Awaited<ReturnType<TestServer['signInAs']>>

beforeAll(async () => {
    mail = await startMailServer(settings => startCoreServer('test', settings))
    member = await mail.server.signInAs('user@tinycld.org')
    const url = `${mail.server.url.replace(/^http/, 'ws')}/ws`
    connection = connect({ url, auth: () => member.token })
})

afterAll(async () => {
    connection?.close()
    await mail?.stop()
})

test('a mail to support@ is in the messages, and the route of it answers', async () => {
    await deliver(mail.smtpPort, {
        from: 'customer@example.test',
        to: 'support@example.test',
        subject: 'A question from outside',
        text: 'The first line.\n.A line with a dot.',
    })

    const client = { id: member.id, connection }
    const messages = await rows(client, 'mailproto/messages')
    const message = messages.find(row => row.subject === 'A question from outside')
    const mailboxes = await rows(client, 'mailproto/mailboxes')
    const support = mailboxes.find(row => row.name === 'support')
    expect(message).toMatchObject({
        mailbox: support?.id,
        envelope_from: 'customer@example.test',
    })

    const raw = await member.fetch(`/api/mailproto/messages/${message?.id}/raw`)
    expect(raw.status).toBe(200)
    expect(await raw.text()).toContain('The first line.\r\n.A line with a dot.')
})
