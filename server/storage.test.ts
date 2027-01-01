// The bytes of the mail count for the storage limit of core (`server/storage.ts`). `mailproto` is a peer, so no hook
// counts its writes: only the recount, each hour.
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
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver } from '../tests/smtp'

const MAILBOXES = 'mailproto/mailboxes'

// Also gives the directory of the server, where its database is
const log = serverLog()

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let person: SignedInClient
let domain: string

beforeAll(async () => {
    mail = await startMailServer(settings =>
        log.capture(() => startWithJobs(() => startCoreServer('test', settings)))
    )
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
    person = await clients.signIn('member')
    await reconcile()
    const found = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    domain = String(found?.id)
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    log.remove()
})

async function reconcile() {
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
}

function withDatabase<T>(run: (database: DatabaseSync) => T): T {
    const [path = ''] = globSync(join(log.directory, '**/db/data.sqlite'))
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        return run(database)
    } finally {
        database.close()
    }
}

/** The counters of Mail: the total of the organization is `mail:`, and one person is `mail:<id>`. */
const counters = () =>
    withDatabase(database =>
        Object.fromEntries(
            database
                .prepare(`SELECT entry, bytes FROM core_storage_usage WHERE package = 'mail'`)
                .all()
                .map(row => [String(row.entry), Number(row.bytes)])
        )
    )

const usedBytes = (mailbox: string) =>
    withDatabase(database =>
        Number(
            database.prepare('SELECT used_bytes FROM mailproto_mailboxes WHERE id = ?').get(mailbox)
                ?.used_bytes ?? 0
        )
    )

/** The bytes of each mailbox, also those of the seed. */
const allBytes = () =>
    withDatabase(database =>
        Number(database.prepare('SELECT sum(used_bytes) AS n FROM mailproto_mailboxes').get()?.n)
    )

/** The recount runs each hour. */
async function recount() {
    await mail.server.clock.advance(60 * 60_000)
    await settleJobs(mail.server)
}

async function address(local_part: string, mailbox: string) {
    await insert(owner, 'mailproto/addresses', { id: newId(), local_part, domain, mailbox })
}

async function receive(local: string, mailbox: string) {
    const before = usedBytes(mailbox)
    await deliver(mail.smtpPort, {
        from: 'ann@example.test',
        to: `${local}@example.test`,
        subject: 'A subject',
        text: 'A text.',
    })
    await untilPasses(async () => expect(usedBytes(mailbox)).toBeGreaterThan(before))
    await settleJobs(mail.server)
}

test('the mail counts at the recount, for its person and for the total', async () => {
    const profiles = await rows(person, 'mailproto/profiles')
    const personal = String(profiles.find(row => row.user === person.id)?.inbox)
    const shared = newId()
    await insert(owner, MAILBOXES, { id: shared, kind: 'shared', name: 'team' })
    const member = { id: newId(), mailbox: shared, user: person.id, role: 'owner' }
    await insert(owner, 'mailproto/members', member)
    // A manager who is a member deletes the mailbox below
    await insert(owner, 'mailproto/members', { ...member, id: newId(), user: owner.id })
    await address('mine', personal)
    await address('team', shared)
    await receive('mine', personal)
    await receive('team', shared)

    await recount()
    const own = usedBytes(personal)
    const total = allBytes()
    expect(usedBytes(shared)).toBeGreaterThan(0)
    expect(counters()['mail:']).toBe(total)
    // The shared mailbox counts for no person
    expect(counters()[`mail:${person.id}`]).toBe(own)

    // A limit of each person refuses no mail: a mail server that cannot write refuses the sender
    const limit = { id: newId(), app: 'core', name: 'storage_limit_bytes', value: 1 }
    await insert(owner, 'core/settings', limit)
    await receive('mine', personal)
    await recount()
    expect(usedBytes(personal)).toBeGreaterThan(own)
    expect(counters()[`mail:${person.id}`]).toBe(usedBytes(personal))

    // The bytes of a deleted mailbox go with its row
    await owner.connection.call('mail.deleteMailbox', { mailbox: shared, name: 'team' })
    // The row goes last, after the messages. The hidden mailbox has no member, so no person reads it
    await untilPasses(() => expect(usedBytes(shared)).toBe(0))
    const withShared = counters()['mail:'] ?? 0
    await recount()
    expect(counters()['mail:']).toBe(allBytes())
    expect(counters()['mail:']).toBeLessThan(withShared)

    // The mailbox of a removed person keeps that person as its owner, but its bytes count for the new owner
    // (`storage-owners.test.ts` has each case)
    const heir = await clients.signIn('member')
    const kept = usedBytes(personal)
    person.connection.close()
    // The hours of the recounts ended the session of the first sign-in for HTTP
    const boss = await clients.signIn('owner')
    // The new owner needs a personal mailbox
    expect((await boss.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    const removal = await boss.fetch(`/api/auth/admin/users/${person.id}?transferTo=${heir.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    })
    expect(removal.status).toBe(200)
    await recount()
    expect(counters()[`mail:${person.id}`] ?? 0).toBe(0)
    const after = await rows(heir, 'mailproto/profiles')
    const ofHeir = String(after.find(row => row.user === heir.id)?.inbox)
    expect(counters()[`mail:${heir.id}`]).toBe(kept + usedBytes(ofHeir))
})
