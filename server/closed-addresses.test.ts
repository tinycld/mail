// Who reads and who opens a closed address. The screen "Closed addresses" counts on both: an admin or owner of the
// organization must read each closed row and the person of each old mailbox, and the server decides who writes.
import { newId, type Row } from '@ferrobase/client'
import {
    insert,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    testClients,
    update,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'

const ADDRESSES = 'mailproto/addresses'

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let admin: SignedInClient
let domain: string
/** A shared mailbox that `sharedOwner` owns, and one of nobody but the seeded owner. */
let desk: string
let other: string
let sharedOwner: SignedInClient
let leaver: { id: string; inbox: string }
let alive: { client: SignedInClient; inbox: string }
let people: Record<'member' | 'guest' | 'readonly' | 'none', SignedInClient>

const reconcile = async () =>
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)

/** The reconciler makes the personal mailbox, so call it first. */
const inboxOf = async (user: string) => {
    const profile = (await rows(owner, 'mailproto/profiles')).find(row => row.user === user)
    expect(profile?.inbox).toBeTruthy()
    return String(profile?.inbox)
}

async function box(name: string, member: string) {
    const id = newId()
    await insert(owner, 'mailproto/mailboxes', { id, kind: 'shared', name })
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox: id,
        user: member,
        role: 'owner',
    })
    return id
}

/** A closed address of `mailbox`. */
async function closedAddress(mailbox: string) {
    const id = newId()
    await insert(owner, ADDRESSES, { id, local_part: id.toLowerCase(), domain, mailbox })
    await update(owner, ADDRESSES, id, { closed: true })
    return id
}

beforeAll(async () => {
    mail = await startMailServer(settings => startCoreServer('test', settings))
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    const found = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    domain = String(found?.id)
    sharedOwner = await clients.signIn('member')
    people = {
        member: await clients.signIn('member'),
        guest: await clients.signIn('guest'),
        readonly: await clients.signIn('admin'),
        none: await clients.signIn('admin'),
    }
    for (const access of ['readonly', 'none'] as const) {
        const row = { id: newId(), user: people[access].id, pkg: 'mail', access }
        await insert(owner, 'core/org_pkg_access', row)
    }
    const gone = await clients.signIn('member')
    const client = await clients.signIn('member')
    await reconcile()
    leaver = { id: gone.id, inbox: await inboxOf(gone.id) }
    alive = { client, inbox: await inboxOf(client.id) }
    desk = await box('desk', sharedOwner.id)
    other = await box('other', owner.id)
    gone.connection.close()
    const answer = await owner.fetch(`/api/auth/admin/users/${leaver.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    })
    expect(answer.status).toBe(200)
}, 120_000)

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

const closedOf = async (client: SignedInClient, mailbox: string) =>
    (await rows(client, ADDRESSES)).filter(row => row.closed && row.mailbox === mailbox)

const closedOfId = async (id: string) => (await rows(owner, ADDRESSES)).find(row => row.id === id)

describe.each(['owner', 'admin'] as const)('the %s of the organization', who => {
    const client = () => (who === 'owner' ? owner : admin)

    test('reads the closed address of a removed person, and who the person was', async () => {
        expect(await closedOf(client(), leaver.inbox)).toHaveLength(1)
        const profiles = await rows(client(), 'mailproto/profiles')
        expect(profiles.find(row => row.inbox === leaver.inbox)?.user).toBe(leaver.id)
        const users = await rows(client(), 'users')
        expect(users.find(row => row.id === leaver.id)).toMatchObject({ deleted: true })
        // The personal mailbox of a person who is here is found in the same way
        expect(profiles.find(row => row.inbox === alive.inbox)?.user).toBe(alive.client.id)
    })

    test('opens a closed address in its mailbox', async () => {
        const id = await closedAddress(desk)
        await update(client(), ADDRESSES, id, { closed: false })
        expect(await closedOfId(id)).toMatchObject({ closed: false, mailbox: desk })
    })

    test('gives a closed address to a shared and to a personal mailbox', async () => {
        for (const mailbox of [other, alive.inbox]) {
            const id = await closedAddress(desk)
            await update(client(), ADDRESSES, id, { closed: false, mailbox, group_id: null })
            expect(await closedOfId(id)).toMatchObject({ closed: false, mailbox })
        }
    })

    test('gives the address of a removed person to another mailbox', async () => {
        const id = await closedAddress(leaver.inbox)
        await update(client(), ADDRESSES, id, { closed: false, mailbox: alive.inbox })
        expect(await closedOfId(id)).toMatchObject({ closed: false, mailbox: alive.inbox })
    })
})

test.each([
    ['member', { code: 'rule_denied' }],
    ['guest', { code: 'rejected' }],
] as const)('a %s cannot open or give a closed address', async (who, refusal) => {
    const id = await closedAddress(desk)
    const sets: Row[] = [{ closed: false }, { closed: false, mailbox: other }]
    for (const set of sets) {
        await expect(update(people[who], ADDRESSES, id, set)).rejects.toMatchObject(refusal)
    }
    expect(await closedOfId(id)).toMatchObject({ closed: true, mailbox: desk })
})

test('the owner of a shared mailbox opens its address, and gives it to no mailbox of another', async () => {
    const id = await closedAddress(desk)
    for (const mailbox of [other, alive.inbox]) {
        await expect(
            update(sharedOwner, ADDRESSES, id, { closed: false, mailbox })
        ).rejects.toMatchObject({ code: 'rule_denied' })
    }
    await update(sharedOwner, ADDRESSES, id, { closed: false })
    expect(await closedOfId(id)).toMatchObject({ closed: false, mailbox: desk })
})

// Core: an admin or owner of the organization always has full access, whatever a level row says
test.each(['readonly', 'none'] as const)('a level %s changes nothing for an admin', async level => {
    const id = await closedAddress(desk)
    await update(people[level], ADDRESSES, id, { closed: false })
    expect(await closedOfId(id)).toMatchObject({ closed: false })
})

test.each([
    ['readonly', 'package_read_only'],
    ['none', 'package_no_access'],
] as const)('a mailbox owner with the level %s cannot open an address', async (level, reason) => {
    const person = await clients.signIn('member')
    const mailbox = await box(`level-${level}`, person.id)
    const id = await closedAddress(mailbox)
    const row = { id: newId(), user: person.id, pkg: 'mail', access: level }
    await insert(owner, 'core/org_pkg_access', row)
    await expect(update(person, ADDRESSES, id, { closed: false })).rejects.toMatchObject({
        code: 'rejected',
        reason,
    })
})
