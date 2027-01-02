// What the database takes and refuses of the writes that the screens of the shared mailboxes make, for each role. The
// rules are those of `mailproto`: the screens only hide what a rule refuses, so this is what the screens depend on.
import { newId, type Row } from '@ferrobase/client'
import {
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    taken,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { MOST_MEMBERS_IN_A_CREATE } from '../shared/write-limits'
import { type MailServer, startMailServer } from '../tests/mail-server'

const MAILBOXES = 'mailproto/mailboxes'
const MEMBERS = 'mailproto/members'
const ADDRESSES = 'mailproto/addresses'

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let admin: SignedInClient
/** An owner of each mailbox of `shared`, and no manager. */
let boss: SignedInClient
let person: SignedInClient
let reader: SignedInClient
let domain: string

beforeAll(async () => {
    mail = await startMailServer(settings => startCoreServer('test', settings))
    clients = testClients(mail.server)
    admin = await clients.signIn('admin')
    boss = await clients.signIn('member')
    person = await clients.signIn('member')
    reader = await clients.signIn('member')
    // The reconciler makes the profiles, with the email name of each user
    expect((await admin.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    const found = (await rows(admin, 'mailproto/domains')).find(row => row.name === 'example.test')
    domain = String(found?.id)
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

const member = (mailbox: string, user: string, role: string) => ({
    id: newId(),
    mailbox,
    user,
    role,
})

const address = (local_part: string, mailbox: string, on = domain) => ({
    id: newId(),
    local_part,
    domain: on,
    mailbox,
})

/** A shared mailbox of `boss`, with `person` as a member and `reader` as a reader. The admin is an owner too. */
async function shared() {
    const id = newId()
    await insert(admin, MAILBOXES, { id, kind: 'shared', name: 'team' })
    await insert(admin, MEMBERS, member(id, admin.id, 'owner'))
    const own = await insert(admin, MEMBERS, member(id, boss.id, 'owner'))
    const plain = await insert(admin, MEMBERS, member(id, person.id, 'member'))
    const read = await insert(admin, MEMBERS, member(id, reader.id, 'reader'))
    return { id, boss: own.id, person: plain.id, reader: read.id }
}

const roleOf = async (id: string) => (await rows(admin, MEMBERS)).find(row => row.id === id)?.role

const insertOp = (collection: string, row: Row) => ({ op: 'insert' as const, collection, row })

const write = (as: SignedInClient, ops: ReturnType<typeof insertOp>[]) =>
    as.connection.write(ops, { jsonFields: new Set<string>() })

test('a mailbox, its members and its addresses are made in one write, or nothing', async () => {
    const first = newId()
    await write(admin, [
        insertOp(MAILBOXES, { id: first, kind: 'shared', name: 'sales' }),
        insertOp(MEMBERS, member(first, admin.id, 'owner')),
        insertOp(ADDRESSES, address('sales', first)),
    ])

    const second = newId()
    const owner = member(second, admin.id, 'owner')
    await expect(
        write(admin, [
            insertOp(MAILBOXES, { id: second, kind: 'shared', name: 'again' }),
            insertOp(MEMBERS, owner),
            insertOp(ADDRESSES, address('sales', second)),
        ])
    ).rejects.toMatchObject(taken)

    expect((await rows(admin, MAILBOXES)).map(row => row.id)).not.toContain(second)
    expect((await rows(admin, MEMBERS)).map(row => row.id)).not.toContain(owner.id)
})

test('the largest create of the dialog passes: the most member rows, each of another person', async () => {
    const others: string[] = []
    for (let n = 1; n < MOST_MEMBERS_IN_A_CREATE; n += 1) {
        others.push((await mail.server.signIn({ role: 'member' })).id)
    }
    const id = newId()
    await write(admin, [
        insertOp(MAILBOXES, { id, kind: 'shared', name: 'crowd' }),
        insertOp(MEMBERS, member(id, admin.id, 'owner')),
        ...others.map(user => insertOp(MEMBERS, member(id, user, 'member'))),
        insertOp(ADDRESSES, address('crowd', id)),
    ])

    const made = (await rows(admin, MEMBERS)).filter(row => row.mailbox === id)
    expect(made).toHaveLength(MOST_MEMBERS_IN_A_CREATE)
})

test('only a manager makes a mailbox', async () => {
    await expect(
        insert(boss, MAILBOXES, { id: newId(), kind: 'shared', name: 'mine' })
    ).rejects.toMatchObject(denied)
})

test('an owner writes the members, and a member and a reader do not', async () => {
    const box = await shared()
    const other = await clients.signIn('member')
    for (const as of [person, reader]) {
        await expect(insert(as, MEMBERS, member(box.id, other.id, 'member'))).rejects.toMatchObject(
            denied
        )
        await expect(update(as, MEMBERS, box.boss, { role: 'reader' })).rejects.toMatchObject(
            denied
        )
        await expect(remove(as, MEMBERS, box.reader)).rejects.toMatchObject(denied)
    }
    await insert(boss, MEMBERS, member(box.id, other.id, 'member'))
})

// G219: a person who is no manager cannot remove the own row, so the screen says to ask another owner
test('a member and a reader cannot leave (G219)', async () => {
    const box = await shared()
    await expect(remove(person, MEMBERS, box.person)).rejects.toMatchObject(denied)
    await expect(remove(reader, MEMBERS, box.reader)).rejects.toMatchObject(denied)
})

const ids = async () => (await rows(admin, MEMBERS)).map(row => row.id)

test('an owner row is not deleted: first another role, then the delete', async () => {
    const box = await shared()
    await expect(remove(admin, MEMBERS, box.boss)).rejects.toMatchObject(denied)
    await update(admin, MEMBERS, box.boss, { role: 'member' })
    await remove(admin, MEMBERS, box.boss)
    expect(await ids()).not.toContain(box.boss)
})

// The rules permit the two changes in one write. The screen cannot send it: in one `atomic` of the client, the delete
// of a row replaces its update
test('the database takes the change of role and the delete of an owner row in one write', async () => {
    const box = await shared()
    await admin.connection.write(
        [
            { op: 'update', collection: MEMBERS, id: box.boss, set: { role: 'member' } },
            { op: 'delete', collection: MEMBERS, id: box.boss },
        ],
        { jsonFields: new Set<string>() }
    )
    expect(await ids()).not.toContain(box.boss)
})

test('the last owner keeps the role', async () => {
    const id = newId()
    await insert(admin, MAILBOXES, { id, kind: 'shared', name: 'one' })
    const own = await insert(admin, MEMBERS, member(id, admin.id, 'owner'))
    await expect(update(admin, MEMBERS, own.id, { role: 'member' })).rejects.toMatchObject(denied)
})

// The rule of an update asks "an owner" and "another owner row" with `exists`, which leaves out the row itself. So a
// person whose one owner row is the row of the change is no owner to the rule, also with another owner
test('an owner who is no manager cannot change the own row', async () => {
    const box = await shared()
    await expect(update(boss, MEMBERS, box.boss, { role: 'member' })).rejects.toMatchObject(denied)
    await update(boss, MEMBERS, box.person, { role: 'reader' })
    expect(await roleOf(box.boss)).toBe('owner')
})

test('an owner through a group cannot change the row of that group', async () => {
    const group = newId()
    await insert(admin, 'user_groups', { id: group, name: `crew ${group}` })
    const lead = await clients.signIn('member')
    await insert(admin, 'group_members', { id: newId(), group_id: group, user: lead.id })
    const box = await shared()
    const row = await insert(admin, MEMBERS, {
        id: newId(),
        mailbox: box.id,
        group_id: group,
        role: 'owner',
    })
    await expect(update(lead, MEMBERS, row.id, { role: 'member' })).rejects.toMatchObject(denied)
    await update(lead, MEMBERS, box.person, { role: 'reader' })

    // With a second row that gives the role, the row of the group is a row as each other
    await insert(admin, MEMBERS, member(box.id, lead.id, 'owner'))
    await update(lead, MEMBERS, row.id, { role: 'member' })
})

test('an owner who is no manager makes an address, but not a reserved one', async () => {
    const box = await shared()
    await insert(boss, ADDRESSES, address('team', box.id))
    const profile = (await rows(admin, 'mailproto/profiles')).find(row => row.user === person.id)
    const name = String(profile?.email_name)
    for (const local of ['*', 'postmaster', 'abuse', name]) {
        await expect(insert(boss, ADDRESSES, address(local, box.id))).rejects.toMatchObject(denied)
    }
    await expect(insert(boss, ADDRESSES, address('team', box.id))).rejects.toMatchObject(taken)
    for (const as of [person, reader]) {
        await expect(insert(as, ADDRESSES, address('other', box.id))).rejects.toMatchObject(denied)
    }
})

test('an address of a domain that is not there is refused', async () => {
    const box = await shared()
    await expect(insert(boss, ADDRESSES, address('gone', box.id, newId()))).rejects.toMatchObject({
        code: expect.stringMatching(/^(invalid_row|rule_denied)$/),
    })
})

// The rules do not read the status of the domain, so only the screen keeps it out of the choice
test('the database takes an address of a domain that is not active', async () => {
    const box = await shared()
    const pending = newId()
    await insert(admin, 'mailproto/domains', {
        id: pending,
        name: 'pending.example.test',
        coverage: 'manual',
    })
    await insert(boss, ADDRESSES, address('early', box.id, pending))
})

test('a manager who is no member reads and writes nothing of a mailbox (G209)', async () => {
    const id = newId()
    await insert(admin, MAILBOXES, { id, kind: 'shared', name: 'alone' })
    await insert(admin, MEMBERS, member(id, boss.id, 'owner'))
    expect((await rows(admin, MAILBOXES)).map(row => row.id)).not.toContain(id)
    await expect(update(admin, MAILBOXES, id, { name: 'x' })).rejects.toMatchObject(unseen)
})

// The unique index has `user` and `group_id`, and one of the two is null, so it does not stop a second row. The screen
// does not offer a person or a group that is a member already
test('the database takes a second row of one member', async () => {
    const box = await shared()
    await insert(boss, MEMBERS, member(box.id, person.id, 'reader'))
})

test('only a manager renames and deletes a mailbox', async () => {
    const box = await shared()
    await expect(update(boss, MAILBOXES, box.id, { name: 'x' })).rejects.toMatchObject(denied)
    await expect(remove(boss, MAILBOXES, box.id)).rejects.toMatchObject(denied)
    await update(admin, MAILBOXES, box.id, { name: 'renamed' })
    await remove(admin, MAILBOXES, box.id)
})

// "Set as default" of "My email" makes the identity and names it in the profile in one write
test('a person names a new identity as the default in one write', async () => {
    const other = await clients.signIn('member')
    expect((await admin.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    const own = (await rows(other, 'mailproto/profiles')).find(found => found.user === other.id)
    const inbox = String(own?.inbox)
    const first = (await rows(other, ADDRESSES)).find(found => found.mailbox === inbox)
    const id = newId()
    await other.connection.write(
        [
            insertOp('mailproto/identities', {
                id,
                user: other.id,
                address: String(first?.id),
                mailbox: inbox,
            }),
            {
                op: 'update',
                collection: 'mailproto/profiles',
                id: String(own?.id),
                set: { default_identity: id },
            },
        ],
        { jsonFields: new Set<string>() }
    )
})

// Each write of each collection: `access-level.test.ts`
test('a person with the level readonly writes nothing in mailproto', async () => {
    const box = await shared()
    await insert(admin, 'core/org_pkg_access', {
        id: newId(),
        user: boss.id,
        pkg: 'mail',
        access: 'readonly',
    })
    await expect(insert(boss, MEMBERS, member(box.id, admin.id, 'reader'))).rejects.toMatchObject({
        code: 'rejected',
        reason: 'package_read_only',
    })
})
