// No hook of this package runs in the transaction of a delivery: a hook that fails there makes the server refuse the mail
// with `451`. At the pin, that transaction (`store_copies` of `ferrobase-pkg-mailproto`) writes these collections:
// `mailboxes` (the counters), `folders` (the first mail of a new mailbox), `threads`, `messages`, `states` and
// `thread_states`. It also writes rows of `files` of core. So no `beforeCommit` hook, and no `before` hook of a create
// or an update, of this package can be on one of them. A delivery deletes no row, so a `before` hook of a delete can be.
// A server test cannot make a hook of ours fail, so this test reads in the log which hooks of ours ran.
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
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver } from '../tests/smtp'

const log = serverLog()
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    mail = await startMailServer(settings =>
        log.capture(() => startWithJobs(() => startCoreServer('test', settings)), 'debug')
    )
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    log.remove()
})

/** Each `before` and `beforeCommit` hook of this package that ran, as its kind and collection. */
const hooksIn = (text: string) =>
    [...text.matchAll(/package="mail" kind="(before(?:_commit)?)" collection="([^"]+)"/g)].map(
        ([, kind, collection]) => `${kind} ${collection}`
    )

/** Each guard of this package that ran, by its collection. */
const guardsIn = (text: string) =>
    [...text.matchAll(/package="mail" kind="guard" collection="([^"]+)"/g)].map(([, name]) => name)

// The guards refuse a person by the level in Mail. A write of the server has full authority, so none of them runs for it
test('a reconcile, a delivery, a removal of a user and a delete of a mailbox run no guard', async () => {
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const mailbox = newId()
    const leaver = await clients.signIn('member')
    const heir = await clients.signIn('member')
    const reconcile = async () =>
        expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'gone' })
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: owner.id,
        role: 'owner',
    })
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: 'gone',
        domain: String(domain?.id),
        mailbox,
    })
    await settleJobs(mail.server)
    // A write of a client runs its guard, so the log can show one
    expect(guardsIn(log.read())).toContain('mailproto/members')
    const mark = log.read().length

    await reconcile()
    await deliver(mail.smtpPort, {
        from: 'ann@example.test',
        to: 'gone@example.test',
        subject: 'Four',
        text: 'A text.',
    })
    await untilPasses(async () => {
        const arrivals = await rows(owner, 'mail/arrivals')
        expect(arrivals.filter(row => row.mailbox === mailbox)).toHaveLength(1)
    })
    leaver.connection.close()
    const removal = await owner.fetch(`/api/auth/admin/users/${leaver.id}?transferTo=${heir.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    })
    expect((await removal.json()).packages.mail).toEqual({ personalMailboxesHandedOver: 1 })
    await owner.connection.call('mail.deleteMailbox', { mailbox, name: 'gone' })
    await untilPasses(async () => {
        const left = await rows(owner, 'mailproto/mailboxes')
        expect(left.map(row => row.id)).not.toContain(mailbox)
    })
    // A mailbox in delete is hidden at once, and its job runs again after a delay for each part. `settleJobs` does not
    // run a delayed job, so the delete of its address would run in the next test
    await mail.server.jobs.drain({ withinMs: 60_000 })
    await settleJobs(mail.server)

    expect(guardsIn(log.read().slice(mark))).toEqual([])
})

const WRITTEN = ['folders', 'threads', 'messages', 'states', 'thread_states']

test('a delivery runs no hook of this package in its transaction', async () => {
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const group = newId()
    const mailbox = newId()
    await insert(owner, 'user_groups', { id: group, name: 'crew' })
    await insert(owner, 'group_members', { id: newId(), group_id: group, user: owner.id })
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'new' })
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: owner.id,
        role: 'owner',
    })
    const address = (local_part: string, to: Record<string, string>) =>
        insert(owner, 'mailproto/addresses', {
            id: newId(),
            local_part,
            domain: String(domain?.id),
            ...to,
        })
    await address('new', { mailbox })
    const answer = await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })
    expect(answer.status).toBe(200)
    await address('crew', { group_id: group })
    await settleJobs(mail.server)

    // The log shows a hook of ours: the setup above ran the audit of a domain, a member or an address
    expect(hooksIn(log.read())).toContain('before_commit mailproto/members')
    // The refusal of a member or an address of a mailbox in delete: no delivery writes these two collections
    expect(hooksIn(log.read())).toContain('before mailproto/members')
    expect(hooksIn(log.read())).toContain('before mailproto/addresses')
    const mark = log.read().length

    const first = '<first@example.test>'
    const from = 'ann@example.test'
    // The second mail joins the thread of the first, and a junk mail goes to another folder
    await deliver(mail.smtpPort, {
        from,
        to: 'new@example.test',
        subject: 'One',
        text: 'A text.',
        headers: { 'Message-ID': first },
    })
    await deliver(mail.smtpPort, {
        from,
        to: 'new@example.test',
        subject: 'Re: One',
        text: 'A text.',
        headers: { 'In-Reply-To': first, References: first },
    })
    await deliver(mail.smtpPort, { from, to: 'crew@example.test', subject: 'Two', text: 'A text.' })
    await deliver(mail.smtpPort, {
        from,
        to: 'support@example.test',
        subject: 'Three',
        text: 'http://192.0.2.1/x',
        headers: { From: `"boss@other.test" <${from}>`, Date: null, 'Message-ID': null },
    })
    await untilPasses(async () => {
        const arrivals = await rows(owner, 'mail/arrivals')
        expect(arrivals.filter(row => row.mailbox === mailbox)).toHaveLength(2)
    })
    await settleJobs(mail.server)

    for (const collection of WRITTEN) {
        const found = await rows(owner, `mailproto/${collection}`)
        expect(found.length, collection).toBeGreaterThan(0)
    }
    // The hook that starts the rules is on the arrivals, which only a job writes, and no delivery
    const ran = new Set(hooksIn(log.read().slice(mark)))
    expect([...ran]).toEqual(['before_commit mail/arrivals'])
})
