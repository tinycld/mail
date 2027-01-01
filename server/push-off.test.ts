// The built-in push of `mailproto` is off for each person (G208, G229). A test server has no device that can show a
// push, so the test reads the rows that `mailproto` writes in the transaction of a delivery: one `push` row for each user
// who gets a push of that mail (`src/after_commit.rs` of `mailproto`). The row stays for `notifyBatch`, 2 minutes.
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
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
    update,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver } from '../tests/smtp'

const PROFILES = 'mailproto/profiles'

// Also gives the directory of the server, where its database is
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

const reconcile = async () =>
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)

const notifyOf = async (user: SignedInClient) =>
    (await rows(owner, PROFILES)).find(row => row.user === user.id)?.notify

function pushRowsOf(user: SignedInClient) {
    const [path = ''] = globSync(join(log.directory, '**/db/data.sqlite'))
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        return database
            .prepare(
                `SELECT count(*) AS n FROM _mailproto_after_commit WHERE kind = 'push' AND user = ?`
            )
            .get(user.id)?.n
    } finally {
        database.close()
    }
}

/** A shared mailbox with the address `local@example.test` and `users` as members. */
async function mailboxOf(local: string, ...users: SignedInClient[]) {
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const mailbox = newId()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: local })
    for (const user of users) {
        const id = newId()
        await insert(owner, 'mailproto/members', { id, mailbox, user: user.id, role: 'owner' })
    }
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain: String(domain?.id),
        mailbox,
    })
    return mailbox
}

/** A mail to `local@example.test`. `member` is a member of the mailbox, who reads its arrivals. */
async function receive(local: string, mailbox: string, member: SignedInClient) {
    await deliver(mail.smtpPort, {
        from: 'ann@example.test',
        to: `${local}@example.test`,
        subject: 'A subject',
        text: 'A text.',
    })
    await untilPasses(async () => {
        const arrivals = await rows(member, 'mail/arrivals')
        expect(arrivals.filter(row => row.mailbox === mailbox)).toHaveLength(1)
    })
    await settleJobs(mail.server)
}

test('a new person gets no push of new mail, before and after the reconciler', async () => {
    const early = await clients.signIn('member')
    await receive('early', await mailboxOf('early', early), early)
    expect(pushRowsOf(early)).toBe(0)

    const known = await clients.signIn('member')
    await reconcile()
    expect(await notifyOf(known)).toBe('off')
    await receive('known', await mailboxOf('known', known), known)
    expect(pushRowsOf(known)).toBe(0)
})

test('the push stays off after a write of the person, of a manager and of the hand-over', async () => {
    const leaver = await clients.signIn('member')
    const heir = await clients.signIn('member')
    await reconcile()
    const profile = async (user: SignedInClient) =>
        String((await rows(owner, PROFILES)).find(row => row.user === user.id)?.id)

    await update(heir, PROFILES, await profile(heir), { notify: 'all' })
    expect(await notifyOf(heir)).toBe('off')
    // Only the person writes the field
    await expect(
        update(owner, PROFILES, await profile(heir), { notify: 'all' })
    ).rejects.toMatchObject({ code: 'rule_denied' })

    leaver.connection.close()
    const removal = await owner.fetch(`/api/auth/admin/users/${leaver.id}?transferTo=${heir.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    })
    expect(removal.status).toBe(200)
    await reconcile()
    await settleJobs(mail.server)
    expect(await notifyOf(heir)).toBe('off')
    expect(await notifyOf(leaver)).toBe('off')
})
