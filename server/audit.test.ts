// The audit log has each change that a person makes of a domain, a mailbox, a member and an address of `mailproto`.
import { newId, type Row } from '@ferrobase/client'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    testClients,
    update,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let person: SignedInClient
let personName: string

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    owner = await clients.signIn('owner')
    person = await clients.signIn('member')
    const users = await rows(owner, 'users')
    personName = String(users.find(row => row.id === person.id)?.name)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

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

test('what the server writes itself, such as the seed, has no entry', async () => {
    const all = await rows(owner, 'core/audit_logs')
    expect(all.filter(entry => String(entry.resource_type).startsWith('mailproto/'))).toEqual([])
})

test('each change of a domain, a mailbox, a member and an address has an entry', async () => {
    const domain = newId()
    const mailbox = newId()
    const ownRow = newId()
    const row = newId()
    const address = newId()

    await insert(owner, 'mailproto/domains', {
        id: domain,
        name: 'audit.example.test',
        coverage: 'manual',
    })
    await update(owner, 'mailproto/domains', domain, { inbound: false })

    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'sales' })
    // A manager reads a mailbox, and thus changes it, only as a member
    await insert(owner, 'mailproto/members', { id: ownRow, mailbox, user: owner.id, role: 'owner' })
    await update(owner, 'mailproto/mailboxes', mailbox, { name: 'orders' })

    await insert(owner, 'mailproto/members', { id: row, mailbox, user: person.id, role: 'member' })
    await update(owner, 'mailproto/members', row, { role: 'reader' })

    await insert(owner, 'mailproto/addresses', {
        id: address,
        local_part: 'sales',
        domain,
        mailbox,
    })
    await update(owner, 'mailproto/addresses', address, { local_part: 'orders' })

    await remove(owner, 'mailproto/addresses', address)
    await remove(owner, 'mailproto/members', row)
    await remove(owner, 'mailproto/mailboxes', mailbox)
    await remove(owner, 'mailproto/domains', domain)

    const domains = 'mailproto/domains'
    expect(await logOf(domain)).toEqual({
        created: made(domains, 'audit.example.test'),
        updated: {
            ...made(domains, 'audit.example.test'),
            changes: { inbound: changed(true, false) },
        },
        deleted: made(domains, 'audit.example.test'),
    })
    expect(await logOf(mailbox)).toEqual({
        created: made('mailproto/mailboxes', 'sales'),
        updated: {
            ...made('mailproto/mailboxes', 'orders'),
            changes: { name: changed('sales', 'orders') },
        },
        deleted: made('mailproto/mailboxes', 'orders'),
    })
    const members = 'mailproto/members'
    expect(await logOf(row)).toEqual({
        created: made(members, personName),
        updated: { ...made(members, personName), changes: { role: changed('member', 'reader') } },
        deleted: made(members, personName),
    })
    const addresses = 'mailproto/addresses'
    expect(await logOf(address)).toEqual({
        created: made(addresses, 'sales'),
        updated: {
            ...made(addresses, 'orders'),
            changes: { local_part: changed('sales', 'orders') },
        },
        deleted: made(addresses, 'orders'),
    })
})

test('the member row of a group has the name of the group', async () => {
    const group = newId()
    const mailbox = newId()
    const row = newId()
    await insert(owner, 'user_groups', { id: group, name: 'Crew' })
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'crew' })
    await insert(owner, 'mailproto/members', { id: row, mailbox, group_id: group, role: 'member' })

    expect(await logOf(row)).toEqual({ created: made('mailproto/members', 'Crew') })
})
