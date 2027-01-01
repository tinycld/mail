// What a search of `mailproto/messages` gives to each person, with the request that the screen makes: the rows, their
// snippets and no count. The screen hides nothing of this; only the rules of the server do.
import { ferrobaseSearch, newId } from '@ferrobase/client'
import { createCollection } from '@tanstack/db'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    testClients,
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import mailproto from '../shared/mailproto'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

const WORD = 'zanzibar'

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let reader: SignedInClient
let mailbox: string
let memberRow: string
let keeper: SignedInClient
const open: { cleanup(): Promise<void> }[] = []

beforeAll(async () => {
    mail = await startMailServer(settings => startCoreServer('test', settings))
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
    reader = await clients.signIn('member')
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    mailbox = newId()
    const local = mailbox.toLowerCase()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: local })
    memberRow = newId()
    await insert(owner, 'mailproto/members', {
        id: memberRow,
        mailbox,
        user: reader.id,
        role: 'reader',
    })
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain: String(domain?.id),
        mailbox,
    })
    // Stays, so that a manager can remove the reader
    keeper = await clients.signIn('admin')
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: keeper.id,
        role: 'owner',
    })
    await deliver(mail.smtpPort, {
        from: 'writer@example.test',
        to: `${local}@example.test`,
        subject: 'A subject',
        text: `We meet in ${WORD} on Friday.`,
    })
}, 120_000)

afterAll(async () => {
    await Promise.all(open.map(found => found.cleanup()))
    clients?.close()
    await mail?.stop()
})

/** A live search of one person, as the screen makes it. */
async function searchOf(person: SignedInClient) {
    const found = createCollection(
        ferrobaseSearch({
            connection: person.connection,
            package: 'mailproto',
            collection: mailproto.messages,
            text: WORD,
            prefix: true,
            orderBy: [
                { field: 'received_at', direction: 'desc' },
                { field: 'id', direction: 'desc' },
            ],
            limit: 10,
            snippets: [{ field: 'body_text', tokens: 16 }],
        })
    )
    open.push(found)
    await found.preload()
    return found
}

const snippetsOf = (found: Awaited<ReturnType<typeof searchOf>>) =>
    found.toArray.map(row => row._snippets?.body_text?.join(''))

test('a reader of the mailbox gets the hit and its snippet', async () => {
    await untilPasses(async () => {
        const found = await searchOf(reader)
        expect(snippetsOf(found)).toEqual([expect.stringContaining(WORD)])
    })
})

test('a person outside the mailbox gets nothing, also a manager', async () => {
    const outsider = await clients.signIn('member')
    const admin = await clients.signIn('admin')
    for (const person of [outsider, admin]) {
        expect((await searchOf(person)).toArray).toEqual([])
    }
    // The owner of the server is no member either
    expect((await searchOf(owner)).toArray).toEqual([])
})

test('a guest gets nothing', async () => {
    const guest = await clients.signIn('guest')

    expect((await searchOf(guest)).toArray).toEqual([])
})

test('a guest with a member row gets no hit', async () => {
    const person = await clients.signIn('guest')
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: person.id,
        role: 'member',
    })

    expect((await searchOf(person)).toArray).toEqual([])
})

// G220, G229: the read rules of `mailproto` do not ask the level of a person. This test turns red when they do
test('with the level none, a member still gets hits and snippets', async () => {
    const person = await clients.signIn('member')
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: person.id,
        role: 'member',
    })
    await insert(owner, 'core/org_pkg_access', {
        id: newId(),
        user: person.id,
        pkg: 'mail',
        access: 'none',
    })

    const found = await searchOf(person)

    expect(snippetsOf(found)).toEqual([expect.stringContaining(WORD)])
})

test('a person who loses the mailbox loses the hit of a live search', async () => {
    const found = await searchOf(reader)
    const subscription = found.subscribeChanges(() => {})
    expect(found.toArray).toHaveLength(1)

    await remove(keeper, 'mailproto/members', memberRow)

    await untilPasses(async () => expect(found.toArray).toEqual([]))
    subscription.unsubscribe()
    expect((await searchOf(reader)).toArray).toEqual([])
})
