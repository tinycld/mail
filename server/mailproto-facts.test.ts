// What `mailproto` of the pin does, where the screens and the server code of this package depend on it. No code of this
// package is under test here: a pin that changes one of these turns this red, and not a screen
import { newId } from '@ferrobase/client'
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

const addressOf = async (mailbox: string) => {
    const found = (await rows(owner, 'mailproto/addresses')).find(row => row.mailbox === mailbox)
    if (!found) throw new Error('the mailbox has no address')
    return { id: String(found.id), domain: String(found.domain) }
}

const messagesIn = async (mailbox: string) =>
    (await rows(owner, 'mailproto/messages')).filter(row => row.mailbox === mailbox)

const post = (to: string, subject: string) =>
    deliver(mail.smtpPort, { from: 'ann@example.test', to, subject, text: 'x' })

test('a closed address takes no mail and no new identity, and works again when it opens', async () => {
    const box = await shared('closing')
    const { id } = await addressOf(box.id)
    const identity = { user: owner.id, address: id, mailbox: box.id }
    await insert(owner, 'mailproto/identities', { id: newId(), ...identity })
    await post(box.address, 'Before')

    await update(owner, 'mailproto/addresses', id, { closed: true })

    await expect(post(box.address, 'While closed')).rejects.toThrow('550')
    const other = await clients.signIn('member')
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox: box.id,
        user: other.id,
        role: 'member',
    })
    await expect(
        insert(other, 'mailproto/identities', { id: newId(), ...identity, user: other.id })
    ).rejects.toThrow()
    // The identity that was made before stays, on the closed address
    const identities = await rows(owner, 'mailproto/identities')
    expect(identities.filter(row => row.address === id)).toMatchObject([{ user: owner.id }])
    // The old mail keeps its address, and the name cannot be a second row
    expect((await messagesIn(box.id)).map(row => row.delivered_to)).toEqual([id])
    await expect(
        insert(owner, 'mailproto/addresses', {
            id: newId(),
            local_part: 'closing',
            domain: String((await addressOf(box.id)).domain),
            mailbox: box.id,
        })
    ).rejects.toThrow()
    await expect(remove(owner, 'mailproto/addresses', id)).rejects.toThrow()

    await update(owner, 'mailproto/addresses', id, { closed: false })

    await post(box.address, 'Open again')
    expect(await messagesIn(box.id)).toHaveLength(2)
})

test('a closed address moves to another mailbox by an owner of both, and by no other owner', async () => {
    const from = await shared('moving')
    const to = await shared('taking')
    const { id } = await addressOf(from.id)
    await post(from.address, 'Old')
    await update(owner, 'mailproto/addresses', id, { closed: true })
    // Owns the target only
    const stranger = await clients.signIn('member')
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox: to.id,
        user: stranger.id,
        role: 'owner',
    })
    const move = { mailbox: to.id, closed: false }

    await expect(update(stranger, 'mailproto/addresses', id, move)).rejects.toMatchObject({
        code: 'rule_denied',
    })

    await update(owner, 'mailproto/addresses', id, move)
    await post(from.address, 'New')
    expect(await messagesIn(from.id)).toHaveLength(1)
    expect(await messagesIn(to.id)).toHaveLength(1)
})

test('a closed address is refused, also with a catch-all address of its domain', async () => {
    const closed = await shared('gone')
    const { id, domain } = await addressOf(closed.id)
    await update(owner, 'mailproto/addresses', id, { closed: true })
    // The seed of `mailproto` has a catch-all row of the domain
    const star = (await rows(owner, 'mailproto/addresses')).find(
        row => row.local_part === '*' && row.domain === domain
    )
    expect(star).toMatchObject({ closed: false })

    // The catch-all takes a name that no row has, and not a closed one
    await post('nobody-at-all@example.test', 'Unknown')
    await expect(post(closed.address, 'For the closed one')).rejects.toThrow('550')
})

// The screens and the specs count on this: no call of the reconcile for a new person
test('a new user gets a profile and a personal mailbox at once', async () => {
    const person = await clients.signIn('member')

    await untilPasses(async () => {
        const profile = (await rows(person, 'mailproto/profiles')).find(
            row => row.user === person.id
        )
        expect(profile?.inbox).toBeTruthy()
    })
})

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
