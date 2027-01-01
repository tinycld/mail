// A person is removed. With a new owner, that person gets the personal mailbox of the removed one. `mailproto` does
// the rest of its own rows: the tests of it here are of what this package and its help depend on.
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import {
    insert,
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
import { serverLog } from '../tests/server-log'
import { deliver } from '../tests/smtp'

const MAILBOXES = 'mailproto/mailboxes'
const MEMBERS = 'mailproto/members'

const log = serverLog()

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    mail = await startMailServer(settings =>
        log.capture(() => startWithJobs(() => startCoreServer('test', settings)))
    )
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    log.remove()
})

/** Reads the database file, which passes each rule: no person reads all members of a mailbox that is not their own. */
function inDatabase(sql: string, ...values: string[]) {
    const [path = ''] = globSync(join(log.directory, 'tinycld-jobs-*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return database.prepare(sql).all(...values)
    } finally {
        database.close()
    }
}

const membersOf = (mailbox: string) =>
    inDatabase(
        'SELECT id, user, role FROM mailproto_members WHERE mailbox = ? ORDER BY user',
        mailbox
    ).map(({ id, user, role }) => ({ id: String(id), user: String(user), role: String(role) }))

const roles = (mailbox: string) =>
    Object.fromEntries(membersOf(mailbox).map(({ user, role }) => [user, role]))

async function reconcile() {
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
}

async function change(id: string, values: Row) {
    const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
    })
    expect(answer.status).toBe(200)
}

/** A new user with a name, the personal mailbox and the email name. */
async function person(name: string) {
    const client = await clients.signIn('member')
    await change(client.id, { name })
    await reconcile()
    const [profile] = inDatabase(
        'SELECT email_name, inbox FROM mailproto_profiles WHERE user = ?',
        client.id
    )
    return {
        ...client,
        mailbox: String(profile?.inbox),
        address: `${String(profile?.email_name)}@example.test`,
    }
}

async function remove(leaver: SignedInClient, to?: SignedInClient, query = '') {
    if (!query) leaver.connection.close()
    const target = to ? `?transferTo=${to.id}${query}` : ''
    const answer = await owner.fetch(`/api/auth/admin/users/${leaver.id}${target}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    })
    return { status: answer.status, body: await answer.json() }
}

/** The entries of the audit log for members with this label. */
async function entries(label: string) {
    const all = await rows(owner, 'core/audit_logs')
    return all
        .filter(entry => entry.resource_type === MEMBERS && entry.resource_label === label)
        .map(({ verb, resource_id, actor }) => ({ verb, resource_id, actor }))
}

test('the new owner gets the personal mailbox, its old mail and its arrival rows', async () => {
    const leaver = await person('Lee Leaver')
    const heir = await person('Hana Heir')
    const subject = 'before the removal'
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: leaver.address,
        subject,
        text: 'A text.',
    })
    await untilPasses(async () => {
        const arrived = await rows(leaver, 'mail/arrivals')
        expect(arrived.map(row => row.subject)).toContain(subject)
    })
    const before = roles(leaver.mailbox)

    const dry = await remove(leaver, heir, '&dryRun=true')
    expect(dry.body.packages.mail).toEqual({ personalMailboxesHandedOver: 1 })
    expect(roles(leaver.mailbox)).toEqual(before)
    expect(await entries('Hana Heir: Lee Leaver')).toEqual([])

    const done = await remove(leaver, heir)
    expect(done.status).toBe(200)
    expect(done.body.packages.mail).toEqual({ personalMailboxesHandedOver: 1 })

    // The row of the leaver stays, and the reconciler takes neither row away
    await reconcile()
    expect(roles(leaver.mailbox)).toEqual({ [leaver.id]: 'owner', [heir.id]: 'owner' })

    const messages = await rows(heir, 'mailproto/messages')
    expect(messages.filter(row => row.mailbox === leaver.mailbox).map(row => row.subject)).toEqual([
        subject,
    ])
    const arrivals = await rows(heir, 'mail/arrivals')
    expect(arrivals.filter(row => row.mailbox === leaver.mailbox).map(row => row.subject)).toEqual([
        subject,
    ])

    // Exactly ONE entry: the audit hook of the members runs in no delete of a user
    const row = membersOf(leaver.mailbox).find(({ user }) => user === heir.id)
    expect(await entries('Hana Heir: Lee Leaver')).toEqual([
        { verb: 'created', resource_id: row?.id, actor: owner.id },
    ])

    // An owner manages the members, also with no manager role
    const helper = await person('Helper')
    await insert(heir, MEMBERS, {
        id: newId(),
        mailbox: leaver.mailbox,
        user: helper.id,
        role: 'reader',
    })
})

test('a disabled person hands over the mailbox in the same way', async () => {
    const leaver = await person('Dana Disabled')
    const heir = await person('Second Heir')
    leaver.connection.close()
    await change(leaver.id, { disabled: true })

    expect((await remove(leaver, heir)).status).toBe(200)

    expect(roles(leaver.mailbox)[heir.id]).toBe('owner')
    expect(await entries('Second Heir: Dana Disabled')).toHaveLength(1)
})

test('with no new owner the mailbox stays as it is', async () => {
    const leaver = await person('Alone Leaver')
    const before = membersOf(leaver.mailbox)

    const done = await remove(leaver)

    expect(done.status).toBe(200)
    expect(done.body.packages.mail).toBeUndefined()
    expect(membersOf(leaver.mailbox)).toEqual(before)
    const all = await rows(owner, 'core/audit_logs')
    expect(
        all.filter(
            entry =>
                entry.resource_type === MEMBERS &&
                String(entry.resource_label).includes('Alone Leaver')
        )
    ).toEqual([])
})

test('a guest as the new owner gets no member row, and the log has no name and no address', async () => {
    const leaver = await person('Gone Leaver')
    const guest = await clients.signIn('guest')
    const before = membersOf(leaver.mailbox)

    const done = await remove(leaver, guest)

    expect(done.status).toBe(200)
    expect(done.body.packages.mail).toBeUndefined()
    expect(membersOf(leaver.mailbox)).toEqual(before)
    let lines: string[] = []
    await untilPasses(async () => {
        lines = log
            .read()
            .split('\n')
            .filter(line => line.includes('mail.offboard'))
        expect(lines).toHaveLength(1)
    })
    expect(lines[0]).toContain(leaver.mailbox)
    expect(lines[0]).not.toContain('Gone Leaver')
    expect(lines[0]).not.toContain('@')
})

test.each([
    'reader',
    'member',
    'owner',
] as const)('a new owner who is a %s of the mailbox gets no second row', async role => {
    const leaver = await person(`Leaver of a ${role}`)
    const heir = await person(`Present ${role}`)
    const row = newId()
    // The owner of the organization is a manager, who writes the members of each mailbox
    await insert(owner, MEMBERS, { id: row, mailbox: leaver.mailbox, user: heir.id, role })

    const done = await remove(leaver, heir)

    expect(done.status).toBe(200)
    expect(membersOf(leaver.mailbox).filter(({ user }) => user === heir.id)).toEqual([
        { id: row, user: heir.id, role: 'owner' },
    ])
    const label = `Present ${role}: Leaver of a ${role}`
    const verbs = (await entries(label)).map(entry => entry.verb)
    if (role === 'owner') {
        expect(done.body.packages.mail).toBeUndefined()
        expect(verbs).toEqual(['created'])
    } else {
        expect(done.body.packages.mail).toEqual({ personalMailboxesHandedOver: 1 })
        expect(verbs.sort()).toEqual(['created', 'updated'])
    }
})

async function onlyOwnerOf(leaver: SignedInClient, name: string) {
    const id = newId()
    await insert(owner, MAILBOXES, { id, kind: 'shared', name })
    await insert(owner, MEMBERS, { id: newId(), mailbox: id, user: leaver.id, role: 'owner' })
    return id
}

// Of `mailproto`, and this package adds nothing to it
test('a shared mailbox of the last owner goes to the new owner, and with none it has no owner', async () => {
    const heir = await person('Third Heir')
    const moved = await person('Shared Leaver')
    const handedOver = await onlyOwnerOf(moved, 'handed over')
    const kept = await person('Kept Leaver')
    const left = await onlyOwnerOf(kept, 'left')

    expect((await remove(moved, heir)).status).toBe(200)
    expect((await remove(kept)).status).toBe(200)
    await reconcile()

    expect(roles(handedOver)).toEqual({ [moved.id]: 'owner', [heir.id]: 'owner' })
    expect(roles(left)).toEqual({ [kept.id]: 'owner' })
})

// Also of `mailproto`: it refuses the whole delete before the guest could get an address or a mailbox
test('a guest cannot take over from the last owner of a shared mailbox', async () => {
    const leaver = await person('Refused Leaver')
    await onlyOwnerOf(leaver, 'refused')
    const guest = await clients.signIn('guest')

    const done = await remove(leaver, guest)

    expect(done.status).toBe(409)
    expect(done.body.error.detail).toMatchObject({
        package: 'mailproto',
        reason: 'mail_target_guest',
    })
    expect(roles(leaver.mailbox)).toEqual({ [leaver.id]: 'owner' })
})
