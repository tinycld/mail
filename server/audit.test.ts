// The audit log has each change that a person makes of a domain, a member and an address of `mailproto`. It has no entry
// for a mailbox (G217).
import { newId, type Row } from '@ferrobase/client'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    testClients,
    untilPasses,
    update,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'

let mail: MailServer<TestServer>
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let person: SignedInClient

beforeAll(async () => {
    // With `mailproto` active, which makes the personal mailboxes
    mail = await startMailServer(settings => startCoreServer('test', settings))
    server = mail.server
    clients = testClients(server)
    owner = await clients.signIn('owner')
    person = await clients.signIn('member')
    await named(person, 'Pat')
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

/** Gives the user a name: a user of the tests has none. */
async function named({ id }: SignedInClient, name: string) {
    const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
    })
    expect(answer.status).toBe(200)
}

async function entriesOf(record: string) {
    const all = await rows(owner, 'core/audit_logs')
    return all.filter(entry => entry.resource_id === record)
}

/** Each entry of the record: its verb, collection, label and the changed values, by verb. */
async function logOf(record: string) {
    const entries = await entriesOf(record)
    return Object.fromEntries(
        entries.map(({ verb, resource_type, resource_label, changes }: Row) => [
            verb,
            { resource_type, resource_label, ...(changes ? { changes } : {}) },
        ])
    )
}

const changed = (before: unknown, after: unknown) => expect.objectContaining({ before, after })

const made = (resource_type: string, resource_label: string) => ({ resource_type, resource_label })

const members = 'mailproto/members'

/** A shared mailbox that the owner of the organization owns, so that the owner can change it. */
async function sharedMailbox(name: string) {
    const id = newId()
    await insert(owner, 'mailproto/mailboxes', { id, kind: 'shared', name })
    await insert(owner, members, { id: newId(), mailbox: id, user: owner.id, role: 'owner' })
    return id
}

async function group(name: string) {
    const id = newId()
    await insert(owner, 'user_groups', { id, name })
    return id
}

test('what the server writes itself, such as the seed, has no entry', async () => {
    const all = await rows(owner, 'core/audit_logs')
    expect(all.filter(entry => String(entry.resource_type).startsWith('mailproto/'))).toEqual([])
})

test('each change of a domain, a member and an address has an entry', async () => {
    const domain = newId()
    const row = newId()
    const address = newId()

    await insert(owner, 'mailproto/domains', {
        id: domain,
        name: 'audit.example.test',
        coverage: 'manual',
    })
    await update(owner, 'mailproto/domains', domain, { inbound: false })

    const mailbox = await sharedMailbox('sales')

    await insert(owner, members, { id: row, mailbox, user: person.id, role: 'member' })
    await update(owner, members, row, { role: 'reader' })

    await insert(owner, 'mailproto/addresses', {
        id: address,
        local_part: 'sales',
        domain,
        mailbox,
    })
    await update(owner, 'mailproto/addresses', address, { local_part: 'orders' })

    await remove(owner, 'mailproto/addresses', address)
    await remove(owner, members, row)
    await remove(owner, 'mailproto/domains', domain)

    // One entry for each change: create, update, delete
    for (const record of [domain, row, address]) {
        expect(await entriesOf(record)).toHaveLength(3)
    }
    const domains = 'mailproto/domains'
    expect(await logOf(domain)).toEqual({
        created: made(domains, 'audit.example.test'),
        updated: {
            ...made(domains, 'audit.example.test'),
            changes: { inbound: changed(true, false) },
        },
        deleted: made(domains, 'audit.example.test'),
    })
    const label = 'Pat: sales'
    expect(await logOf(row)).toEqual({
        created: made(members, label),
        updated: { ...made(members, label), changes: { role: changed('member', 'reader') } },
        deleted: made(members, label),
    })
    const addresses = 'mailproto/addresses'
    const sales = 'sales@audit.example.test'
    const orders = 'orders@audit.example.test'
    expect(await logOf(address)).toEqual({
        created: made(addresses, sales),
        updated: {
            ...made(addresses, orders),
            changes: { local_part: changed('sales', 'orders') },
        },
        deleted: made(addresses, orders),
    })
})

// A hook of a mailbox would run in each delivery, and the native audit of `mailproto` has no mailboxes
test('the create, rename and delete of a mailbox have no entry (G217)', async () => {
    const mailbox = await sharedMailbox('temporary')
    await update(owner, 'mailproto/mailboxes', mailbox, { name: 'renamed' })
    await remove(owner, 'mailproto/mailboxes', mailbox)

    expect(await entriesOf(mailbox)).toEqual([])
})

test('the member row of a group has the name of the group and of the mailbox', async () => {
    const crew = await group('Crew')
    const mailbox = await sharedMailbox('crew')
    const row = newId()
    await insert(owner, members, { id: row, mailbox, group_id: crew, role: 'member' })

    expect(await logOf(row)).toEqual({ created: made(members, 'Crew: crew') })
})

test('a personal mailbox has the name of its owner, also after a rename', async () => {
    const holder = await clients.signIn('member')
    const admin = await clients.signIn('admin')
    await named(holder, 'Holly')
    await named(admin, 'Ada')
    // The server makes the personal mailbox
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    let mailbox = ''
    await untilPasses(async () => {
        const own = (await rows(holder, 'mailproto/mailboxes')).find(row => row.owner === holder.id)
        expect(own).toBeDefined()
        mailbox = String(own?.id)
    })
    // A person can change the name of a mailbox, and the log must still say whose mailbox it is
    await insert(owner, members, { id: newId(), mailbox, user: owner.id, role: 'reader' })
    await update(owner, 'mailproto/mailboxes', mailbox, { name: 'Somebody else' })
    const row = newId()
    await insert(admin, members, { id: row, mailbox, user: admin.id, role: 'reader' })

    expect(await logOf(row)).toEqual({ created: made(members, 'Ada: Holly') })
})

test('a removed and a reopened address each have one entry with the names of the mailboxes', async () => {
    const holder = await clients.signIn('member')
    await named(holder, 'Noor')
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    let inbox = ''
    await untilPasses(async () => {
        const own = (await rows(holder, 'mailproto/mailboxes')).find(row => row.owner === holder.id)
        expect(own).toBeDefined()
        inbox = String(own?.id)
    })
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const mailbox = await sharedMailbox('front')
    const address = newId()
    await insert(owner, 'mailproto/addresses', {
        id: address,
        local_part: 'door',
        domain: String(domain?.id),
        mailbox,
    })
    const addresses = 'mailproto/addresses'
    const label = 'door@example.test'
    const added = async () => (await entriesOf(address)).filter(entry => entry.verb !== 'created')

    await update(owner, addresses, address, { closed: true })
    expect(await added()).toMatchObject([
        {
            actor: owner.id,
            verb: 'removed',
            resource_type: addresses,
            resource_label: label,
            metadata: { mailbox: 'front' },
        },
    ])

    await update(owner, addresses, address, { closed: false })
    await update(owner, addresses, address, { closed: true })
    await update(owner, addresses, address, { closed: false, mailbox: inbox })
    const entries = await added()
    expect(entries.map(entry => entry.verb).toSorted()).toEqual([
        'removed',
        'removed',
        'reopened',
        'reopened',
    ])
    expect(entries.filter(entry => entry.verb === 'reopened').map(entry => entry.metadata)).toEqual(
        expect.arrayContaining([
            { old_mailbox: 'front', new_mailbox: 'front' },
            { old_mailbox: 'front', new_mailbox: 'Noor' },
        ])
    )
})

/** A new member, with no name unless the test gives one, and their personal mailbox. */
async function personWithInbox() {
    const client = await clients.signIn('member')
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    const own = (await rows(client, 'mailproto/mailboxes')).find(row => row.owner === client.id)
    expect(own).toBeDefined()
    return { client, inbox: String(own?.id) }
}

test('a give of an open address has the names of the two mailboxes, also with no name of a person', async () => {
    const { client, inbox } = await personWithInbox()
    const user = (await rows(owner, 'users')).find(row => row.id === client.id)
    expect(user?.name).toBe('')
    const signInName = String(user?.username || user?.email)
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const address = newId()
    await insert(owner, 'mailproto/addresses', {
        id: address,
        local_part: 'gate',
        domain: String(domain?.id),
        mailbox: await sharedMailbox('yard'),
    })

    await update(owner, 'mailproto/addresses', address, { mailbox: inbox })

    const entries = await entriesOf(address)
    expect(entries.filter(entry => entry.verb !== 'created')).toMatchObject([
        {
            verb: 'reopened',
            resource_label: 'gate@example.test',
            metadata: { old_mailbox: 'yard', new_mailbox: signInName },
        },
    ])

    const row = newId()
    await insert(owner, members, {
        id: row,
        mailbox: await sharedMailbox('porch'),
        user: client.id,
        role: 'member',
    })
    expect(await logOf(row)).toEqual({ created: made(members, `${signInName}: porch`) })
})

test('a move of a closed address is an update, and a close with a move names the old mailbox', async () => {
    const addresses = 'mailproto/addresses'
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const [from, to] = [await sharedMailbox('here'), await sharedMailbox('there')]
    const address = newId()
    await insert(owner, addresses, {
        id: address,
        local_part: 'hatch',
        domain: String(domain?.id),
        mailbox: from,
    })
    const added = async () => (await entriesOf(address)).filter(entry => entry.verb !== 'created')

    await update(owner, addresses, address, { closed: true, mailbox: to })
    expect(await added()).toMatchObject([{ verb: 'removed', metadata: { mailbox: 'here' } }])

    await update(owner, addresses, address, { mailbox: from })
    expect((await added()).filter(entry => entry.verb !== 'removed')).toMatchObject([
        {
            verb: 'updated',
            resource_label: 'hatch@example.test',
            metadata: { old_mailbox: 'there', new_mailbox: 'here' },
        },
    ])
    expect(await added()).toHaveLength(2)
})

// More rows than one list of a filter takes (100), so the labels come from two reads. The app deletes a mailbox with a
// server function, which has no entry for a row. Only another client deletes the row of the mailbox, as here
test('the delete of the row of a mailbox with 120 members has an entry for each one', async () => {
    const mailbox = await sharedMailbox('crowd')
    const ids: string[] = []
    for (let at = 0; at < 120; at += 1) {
        const row = newId()
        await insert(owner, members, {
            id: row,
            mailbox,
            group_id: await group(`crowd ${at}`),
            role: 'member',
        })
        ids.push(row)
    }

    await remove(owner, 'mailproto/mailboxes', mailbox)

    const all = await rows(owner, 'core/audit_logs')
    const gone = new Set(ids)
    const deleted = all.filter(
        entry => entry.verb === 'deleted' && gone.has(String(entry.resource_id))
    )
    expect(deleted).toHaveLength(ids.length)
    // The mailbox is gone when the hook reads, so the label has the group only
    expect(deleted.map(entry => entry.resource_label)).toContain('crowd 0')
    expect(deleted.map(entry => entry.resource_label)).toContain('crowd 119')
})
