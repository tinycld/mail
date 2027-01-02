// An admin or owner of the organization reads the row of each shared mailbox, its members and its addresses. The row of
// the mailbox says how many messages it has and how much storage. Without a member row of their own they read no mail of
// it: no message, thread, state or folder, no snippet, no file, no token.
import { newId } from '@ferrobase/client'
import {
    insert,
    rows,
    type SignedInClient,
    settleJobs,
    startCoreServer,
    startWithJobs,
    type TestServer,
    testClients,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { imageTokenOf } from '../tests/image-token'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let staff: SignedInClient
let admin: SignedInClient
let mailbox: string
let address: string
let message: string

beforeAll(async () => {
    mail = await startMailServer(settings => startWithJobs(() => startCoreServer('test', settings)))
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
    staff = await clients.signIn('member')
    admin = await clients.signIn('admin')
    // The label of an audit entry has the name of the person
    const renamed = await owner.fetch(`/api/auth/admin/users/${admin.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Ada' }),
    })
    expect(renamed.status).toBe(200)
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    mailbox = newId()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'vault' })
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: staff.id,
        role: 'owner',
    })
    address = newId()
    await insert(owner, 'mailproto/addresses', {
        id: address,
        local_part: 'vault',
        domain: String(domain?.id),
        mailbox,
    })
    await deliver(mail.smtpPort, {
        from: 'ann@example.test',
        to: 'vault@example.test',
        subject: 'Payroll',
        text: 'The numbers of March.',
        html: '<p>The numbers of March.</p>',
    })
    // The job that writes the arrival
    await settleJobs(mail.server)
    const found = await ofBox(staff, 'mail/arrivals')
    expect(found).toHaveLength(1)
    message = String(found[0]?.message)
}, 120_000)

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

const ofBox = async (person: SignedInClient, collection: string) =>
    (await rows(person, collection)).filter(row => row.mailbox === mailbox)

const MAIL = [
    'mailproto/messages',
    'mailproto/states',
    'mailproto/threads',
    'mailproto/thread_states',
    'mailproto/folders',
    'mailproto/deliveries',
    'mail/arrivals',
]

test('the admin reads the mailbox, its member rows and its address', async () => {
    const boxes = await rows(admin, 'mailproto/mailboxes')
    expect(boxes.map(row => row.id)).toContain(mailbox)
    expect(await ofBox(admin, 'mailproto/members')).toHaveLength(1)
    expect(await ofBox(admin, 'mailproto/addresses')).toHaveLength(1)
})

test('the admin sees how many messages the mailbox has and how much storage', async () => {
    const boxes = await rows(admin, 'mailproto/mailboxes')

    // Each field of the row: a new one that says something of the mail turns this red
    expect(boxes.find(row => row.id === mailbox)).toEqual({
        _version: expect.any(Number),
        id: mailbox,
        kind: 'shared',
        name: 'vault',
        display_name: null,
        owner: null,
        quota_bytes: null,
        message_count: 1,
        used_bytes: expect.any(Number),
    })
    expect(boxes.find(row => row.id === mailbox)?.used_bytes).toBeGreaterThan(0)
})

test('the admin reads no row of its mail', async () => {
    // The member reads rows, so an empty answer of the admin says something
    for (const collection of ['mailproto/messages', 'mailproto/states', 'mailproto/threads']) {
        expect(await ofBox(staff, collection)).not.toEqual([])
    }
    for (const collection of MAIL) {
        expect([collection, await ofBox(admin, collection)]).toEqual([collection, []])
    }
})

test('the admin gets no HTML, no raw mail and no token of the images', async () => {
    for (const part of ['html', 'raw']) {
        const path = `/api/mailproto/messages/${message}/${part}`
        const mine = await staff.fetch(path)
        const theirs = await admin.fetch(path)
        expect([part, mine.status, theirs.status]).toEqual([part, 200, 404])
    }
    await expect(imageTokenOf(admin, message)).rejects.toThrow()
})

test('the admin cannot send from its address', async () => {
    await expect(
        insert(admin, 'mailproto/identities', { id: newId(), user: admin.id, address, mailbox })
    ).rejects.toThrow()
})

// Last: it makes the admin a member. The rule of `mailproto` permits that, and its audit log records it
test('the admin reads the mail after a member row of their own', async () => {
    const id = newId()
    await insert(admin, 'mailproto/members', { id, mailbox, user: admin.id, role: 'reader' })

    expect(await ofBox(admin, 'mailproto/messages')).toHaveLength(1)
    const log = await rows(owner, 'core/audit_logs')
    expect(log.filter(entry => entry.resource_id === id)).toMatchObject([
        {
            actor: admin.id,
            verb: 'created',
            resource_type: 'mailproto/members',
            resource_label: 'Ada: vault',
        },
    ])
})
