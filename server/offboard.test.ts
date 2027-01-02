// A person is removed. With a new owner, that person gets the personal mailbox of the removed one. `mailproto` does
// the rest of its own rows: the tests of it here are of what this package and its help depend on.
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import {
    insert,
    rows,
    type SignedInClient,
    startCoreServer,
    startWithJobs,
    type TestServer,
    testClients,
    untilPasses,
    update,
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

// Of `mailproto`, and our hand-over adds the access to the old mail only
test('new mail to the address of a removed person arrives in the inbox of the new owner', async () => {
    const leaver = await person('Moved Leaver')
    const heir = await person('Taking Heir')
    const post = (subject: string) =>
        deliver(mail.smtpPort, {
            from: 'sender@example.test',
            to: leaver.address,
            subject,
            text: 'A text.',
        })
    const subjectsIn = (mailbox: string) =>
        inDatabase('SELECT subject FROM mailproto_messages WHERE mailbox = ?', mailbox).map(
            row => row.subject
        )
    await post('Old')

    expect((await remove(leaver, heir)).status).toBe(200)
    await post('New')

    expect(subjectsIn(leaver.mailbox)).toEqual(['Old'])
    expect(subjectsIn(heir.mailbox)).toContain('New')
    expect(roles(leaver.mailbox)[heir.id]).toBe('owner')
})

// The address stays as a closed row, so the removal rewrites no message of it, whatever the size of the mailbox
test('a removal with no new owner closes the address and changes no message of it', async () => {
    const leaver = await person('Kept Leaver')
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: leaver.address,
        subject: 'Kept',
        text: 'A text.',
    })
    const messages = () =>
        inDatabase(
            'SELECT delivered_to, _version FROM mailproto_messages WHERE mailbox = ?',
            leaver.mailbox
        )
    const addresses = () =>
        inDatabase('SELECT closed FROM mailproto_addresses WHERE mailbox = ?', leaver.mailbox)
    // After the delivery, `mailproto` writes the text of the attachments, also of a mail with none: a write that is
    // not there yet would count as one of the removal
    await untilPasses(async () =>
        expect(
            inDatabase(
                'SELECT attachment_text FROM mailproto_messages WHERE mailbox = ?',
                leaver.mailbox
            )
        ).toEqual([{ attachment_text: '' }])
    )
    const before = messages()
    expect(before[0]?.delivered_to).toBeTruthy()

    expect((await remove(leaver)).status).toBe(200)

    expect(addresses()).toEqual([{ closed: 1 }])
    // Each change of a row raises its `_version`
    expect(messages()).toEqual(before)
})

test('a removal with no new owner has one entry for each address that it closes', async () => {
    const leaver = await person('Closed Leaver')
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const second = newId()
    await insert(owner, 'mailproto/addresses', {
        id: second,
        local_part: 'second-of-leaver',
        domain: String(domain?.id),
        mailbox: leaver.mailbox,
    })
    const ids = inDatabase(
        'SELECT id FROM mailproto_addresses WHERE mailbox = ?',
        leaver.mailbox
    ).map(({ id }) => String(id))
    expect(ids).toHaveLength(2)

    expect((await remove(leaver)).status).toBe(200)

    const removed = (await rows(owner, 'core/audit_logs')).filter(
        entry => entry.verb === 'removed' && ids.includes(String(entry.resource_id))
    )
    const expected = (label: string) =>
        expect.objectContaining({
            actor: owner.id,
            resource_type: 'mailproto/addresses',
            resource_label: label,
            metadata: { mailbox: 'Closed Leaver' },
        })
    expect(removed).toHaveLength(2)
    expect(removed).toEqual(
        expect.arrayContaining([
            expected(leaver.address),
            expected('second-of-leaver@example.test'),
        ])
    )
})

test('a removal with a new owner has one entry for each address that moves', async () => {
    const leaver = await person('Gone Leaver')
    const heir = await person('Next Heir')
    const guest = await clients.signIn('guest')
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const add = async (local_part: string) => {
        const id = newId()
        await insert(owner, 'mailproto/addresses', {
            id,
            local_part,
            domain: String(domain?.id),
            mailbox: leaver.mailbox,
        })
        return id
    }
    await add('second-of-gone')
    // A closed address moves too, and stays closed
    const shut = await add('shut-of-gone')
    await update(owner, 'mailproto/addresses', shut, { closed: true })
    const ids = inDatabase(
        'SELECT id FROM mailproto_addresses WHERE mailbox = ?',
        leaver.mailbox
    ).map(({ id }) => String(id))
    const moves = async () =>
        (await rows(owner, 'core/audit_logs')).filter(
            entry =>
                ids.includes(String(entry.resource_id)) &&
                // The entries of the setup
                entry.verb !== 'created' &&
                entry.verb !== 'removed'
        )

    expect((await remove(leaver, guest, '&dryRun=true')).status).not.toBe(200)
    expect((await remove(leaver, heir, '&dryRun=true')).status).toBe(200)
    expect(await moves()).toEqual([])
    expect((await remove(leaver, heir)).status).toBe(200)

    const entry = (verb: string, label: string) =>
        expect.objectContaining({
            verb,
            actor: owner.id,
            resource_type: 'mailproto/addresses',
            resource_label: label,
            metadata: { old_mailbox: 'Gone Leaver', new_mailbox: 'Next Heir' },
        })
    const done = await moves()
    expect(done).toHaveLength(3)
    expect(done).toEqual(
        expect.arrayContaining([
            entry('reopened', leaver.address),
            entry('reopened', 'second-of-gone@example.test'),
            entry('updated', 'shut-of-gone@example.test'),
        ])
    )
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

/** Each row of the tables of mail, of `mailproto` and of this package, and of the audit log about them. */
function mailRows() {
    const tables = inDatabase(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'mail*' AND sql NOT LIKE '%VIRTUAL%' AND name NOT LIKE '%fts%' ORDER BY name"
    ).map(({ name }) => String(name))
    const ofTables = tables.map(table => [table, inDatabase(`SELECT * FROM "${table}"`)])
    const audit = inDatabase(
        "SELECT * FROM core_audit_logs WHERE resource_type GLOB 'mail*' ORDER BY id"
    )
    return Object.fromEntries([...ofTables, ['audit', audit]])
}

// Core refuses a guest, so the hook of this package has no case for one. The hooks run in the order of the package names,
// core before mail, and a refusal takes the writes of all of them back
test('a removal with a guest as the new owner is refused and leaves all mail rows', async () => {
    const leaver = await person('Refused Leaver')
    // A mailbox of each kind that a removal hands over, and an arrival row of the leaver
    await inherited('Gone before a refusal', leaver)
    await onlyOwnerOf(leaver, 'refused')
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: leaver.address,
        subject: 'mail before a refusal',
        text: 'A text.',
    })
    await untilPasses(async () => {
        const arrived = await rows(leaver, 'mail/arrivals')
        expect(arrived.map(row => row.subject)).toContain('mail before a refusal')
    })
    const guest = await clients.signIn('guest')
    await reconcile()
    const before = mailRows()
    expect(before.mail_arrivals?.length).toBeGreaterThan(0)
    expect(before.mailproto_members?.length).toBeGreaterThan(0)
    expect(before.mail_heirs?.length).toBeGreaterThan(0)

    const dry = await remove(leaver, guest, '&dryRun=true')
    const done = await remove(leaver, guest)

    expect([dry.status, done.status]).toEqual([409, 409])
    expect(done.body.error.detail).toMatchObject({
        package: 'core',
        reason: 'offboard_guest_heir',
    })
    expect(mailRows()).toEqual(before)
})

/** A mailbox of a removed person, which `holder` got at the removal. */
async function inherited(name: string, holder: SignedInClient) {
    const gone = await person(name)
    expect((await remove(gone, holder)).status).toBe(200)
    return gone
}

test('a mailbox that a person inherited goes on to the next owner, with its old mail', async () => {
    const first = await person('Ada First')
    const second = await person('Ben Second')
    const third = await person('Cleo Third')
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: first.address,
        subject: 'old mail of the first',
        text: 'A text.',
    })
    await untilPasses(async () => {
        const arrived = await rows(first, 'mail/arrivals')
        expect(arrived.map(row => row.subject)).toContain('old mail of the first')
    })
    expect((await remove(first, second)).status).toBe(200)

    const done = await remove(second, third)

    expect(done.status).toBe(200)
    expect(done.body.packages.mail).toEqual({ personalMailboxesHandedOver: 2 })
    expect(roles(first.mailbox)[third.id]).toBe('owner')
    expect(roles(second.mailbox)[third.id]).toBe('owner')
    const messages = await rows(third, 'mailproto/messages')
    expect(messages.map(row => row.subject)).toContain('old mail of the first')
    // The label has the person of the mailbox, and not the one who leaves now
    expect(await entries('Cleo Third: Ada First')).toHaveLength(1)
    expect(await entries('Cleo Third: Ben Second')).toHaveLength(1)
})

test('access to the mailbox of a live person does not go on to the next owner', async () => {
    const live = await person('Live Person')
    const helper = await person('Helping Admin')
    const heir = await person('Heir of the admin')
    await insert(owner, MEMBERS, {
        id: newId(),
        mailbox: live.mailbox,
        user: helper.id,
        role: 'owner',
    })
    const before = membersOf(live.mailbox)

    const done = await remove(helper, heir)

    expect(done.body.packages.mail).toEqual({ personalMailboxesHandedOver: 1 })
    expect(membersOf(live.mailbox)).toEqual(before)
    const seen = await rows(heir, MAILBOXES)
    expect(seen.map(row => row.id)).not.toContain(live.mailbox)
})

test.each([
    'reader',
    'member',
] as const)('a %s of the mailbox of a removed person passes no access on', async role => {
    const gone = await person(`Gone with a ${role}`)
    expect((await remove(gone)).status).toBe(200)
    const helper = await person(`Only a ${role}`)
    const heir = await person(`Heir of a ${role}`)
    await insert(owner, MEMBERS, { id: newId(), mailbox: gone.mailbox, user: helper.id, role })
    const before = membersOf(gone.mailbox)

    const done = await remove(helper, heir)

    // The own mailbox of the helper only
    expect(done.body.packages.mail).toEqual({ personalMailboxesHandedOver: 1 })
    expect(membersOf(gone.mailbox)).toEqual(before)
})

test('an inherited mailbox stays with no new owner', async () => {
    const alone = await person('Holder with no heir')
    const gone = await inherited('Gone before nobody', alone)
    const before = membersOf(gone.mailbox)

    expect((await remove(alone)).status).toBe(200)

    expect(membersOf(gone.mailbox)).toEqual(before)
})

test('a new owner who has a row of an inherited mailbox gets no second row', async () => {
    const holder = await person('Holder')
    const heir = await person('Reading Heir')
    const gone = await inherited('Gone Long Ago', holder)
    const row = newId()
    await insert(owner, MEMBERS, { id: row, mailbox: gone.mailbox, user: heir.id, role: 'reader' })

    expect((await remove(holder, heir)).status).toBe(200)

    expect(membersOf(gone.mailbox).filter(({ user }) => user === heir.id)).toEqual([
        { id: row, user: heir.id, role: 'owner' },
    ])
})

// The rows of the leaver are read in pages, and the inherited mailbox is after the first one
test('an inherited mailbox is found after many other member rows', async () => {
    const holder = await person('Busy Holder')
    const heir = await person('Busy Heir')
    const boxes = Array.from({ length: 120 }, () => newId())
    const insertOp = (collection: string, row: Row) => ({
        op: 'insert' as const,
        collection,
        row: { id: newId(), ...row },
    })
    await owner.connection.write(
        boxes.flatMap((id, at) => [
            insertOp(MAILBOXES, { id, kind: 'shared', name: `busy ${at}` }),
            insertOp(MEMBERS, { mailbox: id, user: holder.id, role: 'member' }),
        ]),
        { jsonFields: new Set<string>() }
    )
    const gone = await inherited('Gone after the many', holder)

    expect((await remove(holder, heir)).status).toBe(200)

    expect(roles(gone.mailbox)[heir.id]).toBe('owner')
})

test('a person who deletes the own account gives no access to anybody', async () => {
    const email = 'user@tinycld.org'
    const password = 'TestUser1234!'
    const own = createAuth({
        url: mail.server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await own.signIn(email, password)
    await own.reauth({ password })
    await reconcile()
    const id = own.user?.id ?? ''
    const gone = await inherited('Gone before a self-delete', { id } as SignedInClient)
    const before = membersOf(gone.mailbox)

    const done = await own.deleteAccount()

    expect(done.packages.mail).toBeUndefined()
    expect(membersOf(gone.mailbox)).toEqual(before)
})
