// The levels `none` and `readonly` of a person in Mail: the read rule of `mail/arrivals`, the guards on the collections of
// `mailproto`, and `mail.deleteMailbox`. The reads of `mailproto` stay open (G220).
import { newId, type Row } from '@ferrobase/client'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    settleJobs,
    startCoreServer,
    startWithJobs,
    type TestServer,
    testClients,
    untilPasses,
    update,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

const DOMAINS = 'mailproto/domains'
const DOMAIN_GROUPS = 'mailproto/domain_groups'
const MAILBOXES = 'mailproto/mailboxes'
const MEMBERS = 'mailproto/members'
const ADDRESSES = 'mailproto/addresses'
const IDENTITIES = 'mailproto/identities'
const FOLDERS = 'mailproto/folders'

const noAccess = { code: 'rejected', reason: 'package_no_access' }
const readOnly = { code: 'rejected', reason: 'package_read_only' }

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let domain: string

beforeAll(async () => {
    mail = await startMailServer(settings => startWithJobs(() => startCoreServer('test', settings)))
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
    const found = (await rows(owner, DOMAINS)).find(row => row.name === 'example.test')
    domain = String(found?.id)
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

const levelRows = new Map<string, string>()

async function setAccess(user: SignedInClient, access: string, pkg = 'mail') {
    const key = `${user.id}:${pkg}`
    const known = levelRows.get(key)
    if (known !== undefined) return update(owner, 'core/org_pkg_access', known, { access })
    const id = newId()
    await insert(owner, 'core/org_pkg_access', { id, user: user.id, pkg, access })
    levelRows.set(key, id)
}

/**
 * A member who owns a shared mailbox with an address, a folder, an identity and one mail that came in, so the rules of
 * `mailproto` let them make each write that a person who is no manager makes.
 */
async function worker() {
    const user = await clients.signIn('member')
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    const mailbox = newId()
    const local = mailbox.toLowerCase()
    await insert(owner, MAILBOXES, { id: mailbox, kind: 'shared', name: local })
    const member = newId()
    await insert(owner, MEMBERS, { id: member, mailbox, user: user.id, role: 'owner' })
    await insert(owner, MEMBERS, { id: newId(), mailbox, user: owner.id, role: 'owner' })
    const address = newId()
    await insert(owner, ADDRESSES, { id: address, local_part: local, domain, mailbox })
    const folder = newId()
    await insert(user, FOLDERS, { id: folder, mailbox, name: 'Later' })
    const identity = newId()
    await insert(user, IDENTITIES, { id: identity, user: user.id, address, mailbox })
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: `${local}@example.test`,
        subject: 'A subject',
        text: 'A text.',
    })
    await untilPasses(async () => expect(await arrivalsOf(user)).toHaveLength(1))
    await settleJobs(mail.server)
    const of = async (collection: string, mine: (row: Row) => boolean) =>
        String((await rows(user, collection)).find(mine)?.id)
    const profile = await of('mailproto/profiles', row => row.user === user.id)
    const state = await of('mailproto/states', row => row.mailbox === mailbox)
    return { user, mailbox, local, member, address, folder, identity, profile, state }
}

const arrivalsOf = (user: SignedInClient) => rows(user, 'mail/arrivals')

type Worker = Awaited<ReturnType<typeof worker>>

/** One write of each kind in each collection of `mailproto` whose rules take a write of a client. */
function writesOf({
    user,
    mailbox,
    local,
    member,
    address,
    folder,
    identity,
    profile,
    state,
}: Worker) {
    const other = { id: newId(), mailbox, user: owner.id, role: 'reader' }
    return {
        'create domain': () => insert(user, DOMAINS, { id: newId(), name: `${local}.test` }),
        'update domain': () => update(user, DOMAINS, domain, { inbound: true }),
        'delete domain': () => remove(user, DOMAINS, domain),
        'create domain group': () =>
            insert(user, DOMAIN_GROUPS, { id: newId(), domain, group_id: newId() }),
        'update domain group': () => update(user, DOMAIN_GROUPS, newId(), { domain }),
        'delete domain group': () => remove(user, DOMAIN_GROUPS, newId()),
        'create mailbox': () => insert(user, MAILBOXES, { id: newId(), kind: 'shared', name: 'n' }),
        'update mailbox': () => update(user, MAILBOXES, mailbox, { name: 'n' }),
        'delete mailbox': () => remove(user, MAILBOXES, mailbox),
        'create member': () => insert(user, MEMBERS, other),
        'update member': () => update(user, MEMBERS, member, { role: 'owner' }),
        'delete member': () => remove(user, MEMBERS, member),
        'create address': () =>
            insert(user, ADDRESSES, { id: newId(), local_part: `x-${local}`, domain, mailbox }),
        'update address': () => update(user, ADDRESSES, address, { local_part: `y-${local}` }),
        'delete address': () => remove(user, ADDRESSES, address),
        'update profile': () => update(user, 'mailproto/profiles', profile, { notify: 'off' }),
        'create identity': () =>
            insert(user, IDENTITIES, { id: newId(), user: user.id, address, mailbox }),
        'update identity': () => update(user, IDENTITIES, identity, { display_name: 'Me' }),
        'delete identity': () => remove(user, IDENTITIES, identity),
        'create folder': () => insert(user, FOLDERS, { id: newId(), mailbox, name: newId() }),
        'update folder': () => update(user, FOLDERS, folder, { name: newId() }),
        'delete folder': () => remove(user, FOLDERS, folder),
        'update state': () => update(user, 'mailproto/states', state, { seen: true }),
        'delete the mailbox by its function': () =>
            user.connection.call('mail.deleteMailbox', { mailbox, name: local }),
    }
}

/** What each write answered: the reason of a refusal, and `ok` for a write that passed. */
async function answers(worker: Worker) {
    const found: Record<string, string> = {}
    for (const [name, write] of Object.entries(writesOf(worker))) {
        found[name] = await write().then(
            () => 'ok',
            error => String(error.reason ?? error.code)
        )
    }
    return found
}

const allOf = (worker: Worker, reason: string) =>
    Object.fromEntries(Object.keys(writesOf(worker)).map(name => [name, reason]))

describe.each([
    ['readonly', readOnly],
    ['none', noAccess],
])('the level %s', (level, refusal) => {
    test('refuses each write of the person', async () => {
        const person = await worker()
        await setAccess(person.user, level)
        expect(await answers(person)).toEqual(allOf(person, refusal.reason))
    })

    test('refuses each write of a guest with that row', async () => {
        const guest = await clients.signIn('guest')
        await setAccess(guest, level)
        await expect(
            insert(guest, FOLDERS, { id: newId(), mailbox: newId(), name: 'n' })
        ).rejects.toMatchObject(refusal)
    })
})

test('a person with the level readonly reads as before', async () => {
    const { user } = await worker()
    const before = await arrivalsOf(user)
    await setAccess(user, 'readonly')
    expect(await arrivalsOf(user)).toEqual(before)
})

test('a person with the level none reads no arrival, by a first load and by an open query', async () => {
    const { user } = await worker()
    const shown = new Set<string>()
    const end = user.connection.subscribe(
        'mail/arrivals',
        { where: null },
        {
            onSnapshot(found) {
                shown.clear()
                for (const row of found) shown.add(String(row.id))
            },
            onDelta() {},
            onInsert: row => shown.add(String(row.id)),
            onUpdate() {},
            onDelete: id => shown.delete(id),
            onError(error) {
                throw error
            },
        }
    )
    await untilPasses(() => expect(shown.size).toBe(1))

    await setAccess(user, 'none')
    await untilPasses(() => expect([...shown]).toEqual([]))
    expect(await arrivalsOf(user)).toEqual([])

    await setAccess(user, 'full')
    await untilPasses(() => expect(shown.size).toBe(1))
    end()
})

// No guard is on this collection, and its rules have no term of the level: see `schema/read-exceptions.json`
test.each(['readonly', 'none'])('the level %s writes the own notification choice', async level => {
    const person = await clients.signIn('member')
    await setAccess(person, level)
    await insert(person, 'mail/settings', { id: person.id, user: person.id, important_only: true })
    await update(person, 'mail/settings', person.id, { important_only: false })
    expect(await rows(person, 'mail/settings')).toMatchObject([{ important_only: false }])
})

test('a guest with no row writes nothing', async () => {
    const guest = await clients.signIn('guest')
    await expect(
        insert(guest, FOLDERS, { id: newId(), mailbox: newId(), name: 'n' })
    ).rejects.toMatchObject(noAccess)
})

test.each(['owner', 'admin'] as const)('the row of none does not lock out an %s', async role => {
    const person = await clients.signIn(role)
    await setAccess(person, 'none')
    const mailbox = newId()
    await insert(person, MAILBOXES, { id: mailbox, kind: 'shared', name: mailbox })
    await insert(person, MEMBERS, { id: newId(), mailbox, user: person.id, role: 'owner' })
    await insert(person, FOLDERS, { id: newId(), mailbox, name: 'Later' })
})

test('the level none in another package changes nothing', async () => {
    const person = await worker()
    await setAccess(person.user, 'none', 'widgets')
    expect(await arrivalsOf(person.user)).toHaveLength(1)
    await update(person.user, 'mailproto/states', person.state, { seen: true })
    await insert(person.user, FOLDERS, { id: newId(), mailbox: person.mailbox, name: 'Soon' })
})
