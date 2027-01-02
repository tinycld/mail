// `mail.deleteMailbox`: only a manager, only a shared mailbox, and only the mail of that mailbox. The mailbox is hidden
// at once, and a job deletes its mail in parts.
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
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
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver, deliverAll } from '../tests/smtp'
import { filesAndSearchRows, fillMailbox, nothingOfMailbox, rowsOfMailbox } from './mail-fill'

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
const beingDeleted = {
    code: 'rejected',
    reason: 'mailbox_deleting',
    message: 'This mailbox is being deleted.',
}

test('only a manager starts the delete', async () => {
    const box = await shared('keep')
    await send(box.email)
    // A job that starts after the delivery writes the arrival
    await untilPasses(() => expect(rowsOf(box.id).mail_arrivals).toBe(1))
    await settleJobs(mail.server)
    const before = rowsOf(box.id)
    const outsider = await clients.signIn('member')
    const guest = await clients.signIn('guest')
    // An owner of the mailbox who is no manager, a member, and a person with no row
    for (const as of [boss, person, outsider]) {
        await expect(call(as, box.id, box.name)).rejects.toMatchObject(refused)
    }
    // A guest with no row has no write in Mail
    await expect(call(guest, box.id, box.name)).rejects.toMatchObject({
        code: 'rejected',
        reason: 'package_no_access',
    })
    await isUnchanged(box, before)
})

// A manager reads the row of each shared mailbox, and manages it without reading its mail
test('a manager who is no member deletes a shared mailbox', async () => {
    const box = await shared('unread')
    await settleJobs(mail.server)
    const stranger = await clients.signIn('admin')

    await call(stranger, box.id, box.name)

    await settleJobs(mail.server)
    await untilPasses(async () => {
        const left = (await rows(stranger, MAILBOXES)).filter(row => row.id === box.id)
        expect(left).toEqual([])
    })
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
    const noticeRows = () =>
        withDatabase(
            database =>
                database
                    .prepare('SELECT count(*) AS n FROM mail_notices WHERE mailbox = ?')
                    .get(box.id)?.n
        )
    // The two mails of the open window
    expect(noticeRows()).toBe(2)

    const mailboxes = await live(person, MAILBOXES)
    const states = await live(person, 'mailproto/states')
    expect(mailboxes.ids).toContain(box.id)
    const boxStates = withDatabase(database =>
        database
            .prepare('SELECT id FROM mailproto_states WHERE mailbox = ?')
            .all(box.id)
            .map(row => String(row.id))
    )
    const stillOpen = () => boxStates.filter(id => states.ids.has(id))
    await untilPasses(() => expect(stillOpen()).toHaveLength(boxStates.length))
    const deletedAt = Date.now()
    await call(admin, box.id, box.name)

    // The states leave the open screen because the member row is gone, while the job has most of the rows to delete
    await untilPasses(() => expect(stillOpen()).toEqual([]))
    // The arrivals, which have a subject and a sender, go in the first parts
    await untilPasses(() => expect(rowsOf(box.id).mail_arrivals).toBe(0))
    // The job is at work: the mailbox is still there, and no member reads it
    expect(rowsOf(box.id).mailproto_messages).toBeGreaterThan(0)
    // No run is stored for each deleted message: such runs go one after the other, and hold each later `after` hook back.
    // Asked when some parts of messages are gone: before that, no run could be there
    await untilPasses(() => expect(rowsOf(box.id).mailproto_messages).toBeLessThan(2000))
    const runsOfMessages = withDatabase(database =>
        database
            .prepare(
                "SELECT count(*) AS n FROM _jobs WHERE name GLOB 'mailproto/messages:delete:*'"
            )
            .get()
    )
    expect(runsOfMessages?.n).toBe(0)
    // The mailbox cannot be opened again while its mail goes
    await expect(
        insert(admin, MEMBERS, { id: newId(), mailbox: box.id, user: admin.id, role: 'owner' })
    ).rejects.toMatchObject(beingDeleted)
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

    // One entry for the whole delete: none for the member rows and the address that it changes
    const logged = withDatabase(database =>
        database
            .prepare(
                `SELECT resource_type, verb, resource_label FROM core_audit_logs
                WHERE resource_type LIKE 'mailproto/%' AND created >= ?`
            )
            .all(deletedAt)
            .map(row => ({ ...row }))
    )
    expect(logged).toEqual([{ resource_type: MAILBOXES, verb: 'deleted', resource_label: 'gone' }])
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
    // A row of a message that waits in a window goes when the window ends: no member is left to tell
    await mail.server.jobs.drain({ withinMs: 150_000 })
    expect(noticeRows()).toBe(0)
})

// The owner of a mailbox can write capital letters, and can read the id of another address. So the new name also has a part
// that no one can know before
test('no address of another mailbox can block a delete', async () => {
    const victim = await shared('victim')
    const own = await shared('own')
    await insert(boss, ADDRESSES, {
        id: newId(),
        local_part: `DELETED-${victim.address}`,
        domain,
        mailbox: own.id,
    })

    await call(admin, victim.id, victim.name)

    await untilPasses(() => expect(rowsOf(victim.id)).toEqual(nothingOfMailbox))
    await settleJobs(mail.server)
})

// A mail user reads the renamed address. A later pin that reaches a stored name with capital letters fails here
test('no mail reaches a mailbox in delete by the name of its renamed address', async () => {
    const box = await shared('closed')
    withDatabase(database => fillMailbox(database, box.id, 1200))
    await call(admin, box.id, box.name)
    // With no mark the job ends, and the mailbox stays as it is. A direct write: no function takes a delete back
    withDatabase(database =>
        database.prepare('DELETE FROM _kv WHERE key = ?').run(`delete:${box.id}`)
    )
    await settleJobs(mail.server)
    const name = String(
        withDatabase(database =>
            database
                .prepare('SELECT local_part FROM mailproto_addresses WHERE id = ?')
                .get(box.address)
        )?.local_part
    )
    const before = rowsOf(box.id).mailproto_messages

    for (const local of [name, name.toLowerCase(), name.toUpperCase()]) {
        await send(`${local}@example.test`)
    }

    expect(rowsOf(box.id).mailproto_messages).toBe(before)
})

// The state of a delete whose job failed: the mark is there, and an admin can still write rows
test('no member and no address goes to a mailbox in delete', async () => {
    const box = await shared('shut')
    const next = await shared('open')
    const group = newId()
    await insert(admin, 'user_groups', { id: group, name: 'helpers' })
    const newcomer = await clients.signIn('member')
    await settleJobs(mail.server)
    // A direct write: no function leaves a mark with no job
    withDatabase(database =>
        database
            .prepare(
                "INSERT INTO _kv (package, key, value, updated_at) VALUES ('mail', ?, 'true', 0)"
            )
            .run(`delete:${box.id}`)
    )
    const memberRow = (await rows(admin, MEMBERS)).find(
        row => row.mailbox === box.id && row.user === person.id
    )
    const catchAll = (await rows(admin, ADDRESSES)).find(row => row.local_part === '*')
    const address = (local_part: string, mailbox: string) =>
        insert(admin, ADDRESSES, { id: newId(), local_part, domain, mailbox })
    const ways = [
        () =>
            insert(admin, MEMBERS, {
                id: newId(),
                mailbox: box.id,
                user: newcomer.id,
                role: 'member',
            }),
        () =>
            insert(admin, MEMBERS, {
                id: newId(),
                mailbox: box.id,
                group_id: group,
                role: 'member',
            }),
        () => update(admin, MEMBERS, String(memberRow?.id), { role: 'owner' }),
        () => address('shut-too', box.id),
        // A move to the mailbox, also of the catch-all, and a new name for its own address
        () => update(admin, ADDRESSES, next.address, { mailbox: box.id }),
        () => update(admin, ADDRESSES, String(catchAll?.id), { mailbox: box.id }),
        () => update(admin, ADDRESSES, box.address, { local_part: 'shut-again' }),
        // A move out of the mailbox, and a delete of its address
        () => update(admin, ADDRESSES, box.address, { mailbox: next.id }),
        () => update(admin, ADDRESSES, box.address, { mailbox: null, group_id: group }),
        () => remove(admin, ADDRESSES, box.address),
    ]
    for (const way of ways) await expect(way()).rejects.toMatchObject(beingDeleted)
    // Another mailbox takes both
    await address('open-too', next.id)

    await mail.server.cron.run('mail', 'mail-mailbox-delete-retry')
    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
    await settleJobs(mail.server)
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
    const large = {
        from: SENDER,
        to: from.email,
        subject: SUBJECT,
        text: `${'x'.repeat(900)}\n`.repeat(1_100),
    }
    await deliverAll(
        mail.smtpPort,
        Array.from({ length: 160 }, () => large)
    )
    await untilPasses(() => expect(rowsOf(from.id).mailproto_messages).toBe(160))
    await settleJobs(mail.server)
    // The address moves with the mail that it took
    await update(admin, ADDRESSES, from.address, { mailbox: box.id })
    // The rows are past the bytes of one transaction: 16 MiB
    const stored = withDatabase(database =>
        database
            .prepare(
                'SELECT sum(length(body_text)) AS n FROM mailproto_messages WHERE delivered_to = ?'
            )
            .get(from.address)
    )
    expect(Number(stored?.n)).toBeGreaterThan(100_000_000)

    await call(admin, box.id, box.name)

    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
    expect(rowsOf(from.id)).toMatchObject({ mailproto_messages: 160 })
    const marked = withDatabase(database =>
        database
            .prepare('SELECT count(*) AS n FROM mailproto_messages WHERE delivered_to = ?')
            .get(from.address)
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
    // The state after a job that failed for good: the mark is there, and no job is. A direct write: a test cannot make
    // the job fail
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
    // One person in many rows: the count of the rows is what the function refuses
    const added = Array.from({ length: 498 }, () => newId())
    // In parts of 100. The audit hook makes one entry for each row of a write, in the 100 ms that the hooks of a commit
    // have for one collection, and a part takes at most a quarter of it (ruling 361): measured, some 0.11 ms a row, so
    // 11 to 15 ms for 100 rows on a loaded machine, and a slow one has room. One write of all rows can pass the 100 ms
    for (let from = 0; from < added.length; from += 100) {
        await admin.connection.write(
            added.slice(from, from + 100).map(id => ({
                op: 'insert',
                collection: MEMBERS,
                row: { id, mailbox: box.id, user: person.id, role: 'member' },
            }))
        )
    }
    await expect(call(admin, box.id, box.name)).rejects.toMatchObject({
        code: 'rejected',
        reason: 'too_many_members',
    })
    expect(entriesOf(box.id)).toEqual([])
    await remove(admin, MEMBERS, String(added[0]))
    await call(admin, box.id, box.name)
    await untilPasses(() => expect(rowsOf(box.id)).toEqual(nothingOfMailbox))
})

test('the log has no text, subject or address of a message', () => {
    for (const secret of [SUBJECT, SENDER]) expect(log.read()).not.toContain(secret)
})
