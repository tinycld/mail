// `mail.deleteMailbox`: only a manager, only a shared mailbox, and only the mail of that mailbox. The mailbox is hidden
// at once, and a job deletes its mail in parts.
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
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
import {
    filesAndSearchRows,
    fillMailbox,
    nothingOfMailbox,
    rowsOfMailbox,
} from '../tests/mail-fill'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver } from '../tests/smtp'

const MAILBOXES = 'mailproto/mailboxes'
const MEMBERS = 'mailproto/members'
const ADDRESSES = 'mailproto/addresses'
const SENDER = 'secret.sender@example.test'
const SUBJECT = 'SECRETSUBJECT'

const log = serverLog()

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let admin: SignedInClient
/** An owner of each mailbox of `shared`, and no manager. */
let boss: SignedInClient
let person: SignedInClient
let domain: string

function withDatabase<T>(run: (database: DatabaseSync) => T): T {
    const [path = ''] = globSync(join(log.directory, '**/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return run(database)
    } finally {
        database.close()
    }
}

beforeAll(async () => {
    mail = await startMailServer(settings =>
        log.capture(() => startWithJobs(() => startCoreServer('test', settings)))
    )
    clients = testClients(mail.server)
    admin = await clients.signIn('admin')
    boss = await clients.signIn('member')
    person = await clients.signIn('member')
    // The reconciler makes the personal mailbox of each of them
    expect((await admin.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    const found = (await rows(admin, 'mailproto/domains')).find(row => row.name === 'example.test')
    domain = String(found?.id)
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    log.remove()
})

/** A shared mailbox with an address. The admin and `boss` are owners, `person` is a member. */
async function shared(local: string) {
    const id = newId()
    await insert(admin, MAILBOXES, { id, kind: 'shared', name: local })
    for (const [user, role] of [
        [admin.id, 'owner'],
        [boss.id, 'owner'],
        [person.id, 'member'],
    ]) {
        await insert(admin, MEMBERS, { id: newId(), mailbox: id, user, role })
    }
    const address = newId()
    await insert(admin, ADDRESSES, { id: address, local_part: local, domain, mailbox: id })
    return { id, name: local, address, email: `${local}@example.test` }
}

const send = (to: string, attachment?: string) =>
    deliver(mail.smtpPort, {
        from: SENDER,
        to,
        subject: SUBJECT,
        text: 'A text.',
        attachments: attachment
            ? [{ name: 'note.txt', type: 'text/plain', content: attachment }]
            : undefined,
    })

const call = ({ connection }: SignedInClient, mailbox: string, name: string) =>
    connection.call('mail.deleteMailbox', { mailbox, name })

const rowsOf = (mailbox: string) => withDatabase(database => rowsOfMailbox(database, mailbox))

const entriesOf = (mailbox: string) =>
    withDatabase(database =>
        database
            .prepare(
                `SELECT actor, verb, resource_label FROM core_audit_logs
                WHERE resource_type = 'mailproto/mailboxes' AND resource_id = ?`
            )
            .all(mailbox)
            .map(row => ({ ...row }))
    )

const addressOf = async (id: string) => (await rows(admin, ADDRESSES)).find(row => row.id === id)

async function personalMailbox(of: SignedInClient) {
    const profile = (await rows(of, 'mailproto/profiles')).find(row => row.user === of.id)
    return String(profile?.inbox)
}

async function isUnchanged(box: { id: string; address: string; name: string }, before: object) {
    await settleJobs(mail.server)
    expect(rowsOf(box.id)).toEqual(before)
    expect(await addressOf(box.address)).toMatchObject({ local_part: box.name })
    expect(entriesOf(box.id)).toEqual([])
}

const refused = { code: 'rejected', reason: 'mailbox_not_allowed' }

test('only a manager starts the delete', async () => {
    const box = await shared('keep')
    await send(box.email)
    // A job that starts after the delivery writes the arrival
    await untilPasses(() => expect(rowsOf(box.id).mail_arrivals).toBe(1))
    await settleJobs(mail.server)
    const before = rowsOf(box.id)
    const outsider = await clients.signIn('member')
    const guest = await clients.signIn('guest')
    const stranger = await clients.signIn('admin')
    // An owner of the mailbox who is no manager, a member, a person with no row, a guest, and a manager who is no member
    // and so does not read the mailbox (G209)
    for (const as of [boss, person, outsider, guest, stranger]) {
        await expect(call(as, box.id, box.name)).rejects.toMatchObject(refused)
    }
    await isUnchanged(box, before)
})

test('a personal mailbox is not deleted, and an unknown id gives the same refusal', async () => {
    const own = await personalMailbox(person)
    const name = String((await rows(person, MAILBOXES)).find(row => row.id === own)?.name ?? '')
    await settleJobs(mail.server)
    const before = rowsOf(own)
    for (const mailbox of [own, await personalMailbox(admin), newId()]) {
        await expect(call(admin, mailbox, name)).rejects.toMatchObject(refused)
    }
    expect(rowsOf(own)).toEqual(before)
})

test('the name is checked on the server', async () => {
    const box = await shared('named')
    await settleJobs(mail.server)
    const before = rowsOf(box.id)
    for (const name of ['', 'Named', 'other']) {
        await expect(call(admin, box.id, name)).rejects.toMatchObject({
            code: 'rejected',
            reason: 'wrong_name',
        })
    }
    await isUnchanged(box, before)
})

/** The ids of a live list of the user, as the server keeps it. */
function live({ connection }: SignedInClient, collection: string) {
    const ids = new Set<string>()
    const add = (row: Row) => ids.add(String(row.id))
    return new Promise<{ ids: Set<string>; end: () => void }>((resolve, reject) => {
        const end = connection.subscribe(
            collection,
            { where: null },
            {
                onSnapshot(found) {
                    for (const row of found) add(row)
                    resolve({ ids, end: () => end() })
                },
                onDelta(found, deletes) {
                    for (const row of found) add(row)
                    for (const id of deletes) ids.delete(id)
                },
                onInsert: add,
                onUpdate: add,
                onDelete: id => ids.delete(id),
                onError: reject,
            }
        )
    })
}

test('a mailbox of 2,500 messages is hidden at once, and then nothing of it stays', async () => {
    const other = await shared('other')
    await send(other.email, 'A file of the other mailbox.')
    withDatabase(database => fillMailbox(database, other.id, 10, other.address))
    await settleJobs(mail.server)
    const otherRows = rowsOf(other.id)
    const own = rowsOf(await personalMailbox(person))
    const empty = withDatabase(filesAndSearchRows)

    const box = await shared('gone')
    await send(box.email)
    await send(box.email, 'A file of the mailbox.')
    await untilPasses(() => expect(rowsOf(box.id).mail_arrivals).toBe(2))
    await settleJobs(mail.server)
    withDatabase(database => fillMailbox(database, box.id, 2500, box.address))
    expect(rowsOf(box.id)).toMatchObject({ mailproto_messages: 2502, mail_arrivals: 2 })

    const mailboxes = await live(person, MAILBOXES)
    const states = await live(person, 'mailproto/states')
    expect(mailboxes.ids).toContain(box.id)
    const deletedAt = Date.now()
    await call(admin, box.id, box.name)

    // The job is at work: the mailbox is still there, and no member reads it
    expect(rowsOf(box.id).mailproto_messages).toBeGreaterThan(0)
    await untilPasses(() => expect(mailboxes.ids).not.toContain(box.id))
    expect(rowsOf(box.id)).toMatchObject({ mailproto_members: 0 })
    const left = await rows(person, 'mailproto/messages')
    expect(left.filter(row => row.mailbox === box.id)).toEqual([])
    expect(await rows(person, 'mail/arrivals')).not.toContainEqual(
        expect.objectContaining({ mailbox: box.id })
    )

    // The old address is no address of the mailbox: a mail to it goes where an unknown name goes (the seed has a
    // catch-all). A mail to another mailbox comes in
    await send(box.email)
    await send(other.email)
    const lateMessages = withDatabase(database =>
        database
            .prepare(
                'SELECT mailbox FROM mailproto_messages WHERE subject = ? AND received_at >= ?'
            )
            .all(SUBJECT, deletedAt)
            .map(row => row.mailbox)
    )
    expect(lateMessages).toHaveLength(2)
    expect(lateMessages).toContain(other.id)
    expect(lateMessages).not.toContain(box.id)

    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
    await settleJobs(mail.server)
    mailboxes.end()
    states.end()

    expect(entriesOf(box.id)).toEqual([
        { actor: admin.id, verb: 'deleted', resource_label: 'gone' },
    ])
    expect(rowsOf(other.id)).toMatchObject({
        mailproto_mailboxes: 1,
        mailproto_members: otherRows.mailproto_members,
        mailproto_addresses: 1,
        mailproto_messages: Number(otherRows.mailproto_messages) + 1,
        mailproto_states: Number(otherRows.mailproto_states) + 1,
    })
    expect(rowsOf(await personalMailbox(person))).toEqual(own)
    // Only the two late mails add to the files and to the search rows
    expect(withDatabase(filesAndSearchRows)).toEqual({
        files: empty.files + 2,
        fileRefs: empty.fileRefs + 2,
        searchRows: empty.searchRows + 2,
    })
})

test('the address of a deleted mailbox is free at once', async () => {
    const box = await shared('again')
    withDatabase(database => fillMailbox(database, box.id, 1200, box.address))
    await call(admin, box.id, box.name)
    const next = await shared('again')
    await send(next.email)
    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
    await settleJobs(mail.server)
    expect(rowsOf(next.id)).toMatchObject({ mailproto_messages: 1, mailproto_addresses: 1 })
})

// A manager can move an address to another mailbox: the old mailbox keeps the messages that the address took. The delete
// of the address row clears `delivered_to` of each, which is past the bytes of one transaction here
test('a mailbox is deleted with an address that took much mail of another mailbox', async () => {
    const from = await shared('before')
    const box = await shared('after')
    withDatabase(database => {
        fillMailbox(database, from.id, 160, box.address)
        database
            .prepare('UPDATE mailproto_messages SET body_text = ?, size = ? WHERE mailbox = ?')
            .run('x'.repeat(1_000_000), 1_000_000, from.id)
    })

    await call(admin, box.id, box.name)

    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
    expect(rowsOf(from.id)).toMatchObject({ mailproto_messages: 160 })
    const marked = withDatabase(database =>
        database
            .prepare('SELECT count(*) AS n FROM mailproto_messages WHERE delivered_to = ?')
            .get(box.address)
    )
    expect(marked?.n).toBe(0)
}, 120_000)

test('two calls give one delete and one entry', async () => {
    const box = await shared('twice')
    withDatabase(database => fillMailbox(database, box.id, 1200))
    // The second call can come after the mailbox is hidden, which the caller then does not read
    const calls = await Promise.allSettled([
        call(admin, box.id, box.name),
        call(admin, box.id, box.name),
    ])
    expect(calls.map(({ status }) => status)).toContain('fulfilled')
    for (const outcome of calls) {
        if (outcome.status === 'rejected') expect(outcome.reason).toMatchObject(refused)
    }
    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
    await settleJobs(mail.server)
    expect(entriesOf(box.id)).toHaveLength(1)
})

test('the daily job goes on with a delete that has no job', async () => {
    const box = await shared('stuck')
    const marked = await shared('unmarked')
    await settleJobs(mail.server)
    // The state after a job that failed for good: the mark is there, and no job is
    withDatabase(database =>
        database
            .prepare(
                "INSERT INTO _kv (package, key, value, updated_at) VALUES ('mail', ?, 'true', 0)"
            )
            .run(`delete:${box.id}`)
    )
    await mail.server.cron.run('mail', 'mail-mailbox-delete-retry')
    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
    await settleJobs(mail.server)
    // No mark, no delete
    expect(rowsOf(marked.id)).toMatchObject({ mailproto_mailboxes: 1, mailproto_members: 3 })
})

test('a mailbox with 500 member rows is deleted, and one with more is refused', async () => {
    const box = await shared('crowd')
    const addRows = (count: number) =>
        withDatabase(database => {
            const row = database.prepare(
                "INSERT INTO mailproto_members (id, mailbox, user, role, _version, _seq) VALUES (?, ?, ?, 'member', 1, 0)"
            )
            for (let index = 0; index < count; index++) row.run(newId(), box.id, person.id)
        })
    addRows(498)
    await expect(call(admin, box.id, box.name)).rejects.toMatchObject({
        code: 'rejected',
        reason: 'too_many_members',
    })
    expect(entriesOf(box.id)).toEqual([])
    withDatabase(database =>
        database
            .prepare(
                'DELETE FROM mailproto_members WHERE id = (SELECT id FROM mailproto_members WHERE mailbox = ? AND user = ? LIMIT 1)'
            )
            .run(box.id, person.id)
    )
    await call(admin, box.id, box.name)
    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
})

test('the log has no text, subject or address of a message', () => {
    for (const secret of [SUBJECT, SENDER]) expect(log.read()).not.toContain(secret)
})
