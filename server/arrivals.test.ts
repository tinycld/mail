// A mail comes in by SMTP and gets its row of `mail/arrivals`, with the mark of automatic mail.
import { chmodSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type Connection, connect, newId, type Row } from '@ferrobase/client'
import {
    denied,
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
import { deliver, type Mail } from '../tests/smtp'

// Every test mail has these marks, so that a search of the log finds any subject or sender
const SUBJECT = 'SECRETSUBJECT'
const SENDER = 'secret.sender@example.test'

const directory = mkdtempSync(join(tmpdir(), 'tinycld-mail-arrivals-'))
const log = join(directory, 'server.log')

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
const connections: Connection[] = []
/** A seeded member of the shared mailbox `support`. */
let member: { id: string; connection: Connection }
let owner: SignedInClient

// The harness gives no log of a server, so the server is a script that writes it to a file
async function startWithLogFile(settings: Record<string, string>) {
    const before = process.env.FERROBASE_BIN
    const temporary = process.env.TMPDIR
    const real = before ?? resolve(import.meta.dirname, '../../../../ferrobase/ferrobase')
    const program = join(directory, 'ferrobase')
    writeFileSync(program, `#!/bin/sh\nexec "${real}" "$@" 2>>"${log}"\n`)
    chmodSync(program, 0o755)
    process.env.FERROBASE_BIN = program
    try {
        // The database of the server is then below `directory`, for the count of rows that no person reads
        process.env.TMPDIR = directory
        return await startWithJobs(() => startCoreServer('test', settings))
    } catch (error) {
        // The reason of a failed start is in the log only
        throw new Error(`${String(error)}\n${readFileSync(log, 'utf8').slice(-4000)}`)
    } finally {
        if (temporary === undefined) delete process.env.TMPDIR
        else process.env.TMPDIR = temporary
        if (before === undefined) delete process.env.FERROBASE_BIN
        else process.env.FERROBASE_BIN = before
    }
}

async function signInSeeded() {
    const user = await mail.server.signInAs('user@tinycld.org')
    const url = `${mail.server.url.replace(/^http/, 'ws')}/ws`
    const connection = connect({ url, auth: () => user.token })
    connections.push(connection)
    return { id: user.id, connection }
}

beforeAll(async () => {
    mail = await startMailServer(startWithLogFile)
    clients = testClients(mail.server)
    member = await signInSeeded()
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    for (const connection of connections) connection.close()
    await mail?.stop()
    rmSync(directory, { recursive: true, force: true })
})

let sent = 0
async function send(changes: Partial<Mail> = {}) {
    sent += 1
    const subject = `${SUBJECT} ${sent}`
    await deliver(mail.smtpPort, {
        from: SENDER,
        to: 'support@example.test',
        subject,
        text: 'A text.',
        ...changes,
    })
    return subject
}

async function arrivalsOf(client: { id: string; connection: Connection }, subject: string) {
    const all = await rows(client, 'mail/arrivals')
    return all.filter(row => row.subject === subject)
}

/** The arrival rows of one mail, when there are `count` of them. */
async function arrived(
    subject: string,
    client: { id: string; connection: Connection } = member,
    count = 1
) {
    let found: Row[] = []
    await untilPasses(async () => {
        found = await arrivalsOf(client, subject)
        expect(found).toHaveLength(count)
    })
    return found
}

const rowById = async (collection: string, id: unknown) =>
    (await rows(member, collection)).find(row => row.id === id)

/** The verdict, the reasons and the special folder of the message of an arrival. */
async function storedMessage(arrival: Row) {
    const message = await rowById('mailproto/messages', arrival.message)
    const state = (await rows(member, 'mailproto/states')).find(
        row => row.message === arrival.message
    )
    const folder = await rowById('mailproto/folders', state?.folder)
    return { verdict: message?.verdict, reasons: message?.reasons, folder: folder?.special }
}

test('a mail gets one row with the receiving address', async () => {
    const subject = await send({ headers: { From: `"Ann" <${SENDER}>` } })
    const [arrival] = await arrived(subject)
    const message = await rowById('mailproto/messages', arrival.message)
    const address = (await rows(member, 'mailproto/addresses')).find(
        row => row.id === message?.delivered_to
    )

    expect(address).toMatchObject({ local_part: 'support' })
    expect(arrival).toMatchObject({
        id: message?.id,
        mailbox: message?.mailbox,
        thread: message?.thread,
        from_address: SENDER,
        from_name: 'Ann',
        has_attachments: false,
        is_automatic: false,
        received_at: message?.received_at,
        delivered_to: address?.id,
        delivered_address: 'support@example.test',
    })
    expect(await storedMessage(arrival)).toEqual({
        verdict: 'accept',
        reasons: '',
        folder: 'inbox',
    })
})

// The header list of a filter ends at 64 KiB
const padding = Object.fromEntries(
    Array.from({ length: 70 }, (_, at) => [`X-Pad-${at}`, 'a'.repeat(950)])
)

test.each<[string, Partial<Mail>]>([
    ['an automatic reply', { headers: { 'Auto-Submitted': 'auto-replied' } }],
    ['two values', { headers: { 'AUTO-SUBMITTED': ['no', 'Auto-Generated'] } }],
    ['our loop header', { headers: { 'X-TinyCld-Loop': '' } }],
    ['a list', { headers: { Precedence: 'List' } }],
    ['an empty sender of the envelope', { envelopeFrom: '' }],
    ['no Message-ID', { headers: { 'Message-ID': null, 'Auto-Submitted': 'auto-generated' } }],
    [
        'a loop header after 64 KiB of fields',
        { headers: { ...padding, 'X-TinyCld-Loop': 'tinycld.example.test' } },
    ],
])('%s is automatic, and stays in the inbox', async (_name, changes) => {
    const subject = await send(changes)
    const [arrival] = await arrived(subject)
    expect(arrival.is_automatic).toBe(true)
    expect(await storedMessage(arrival)).toEqual({
        verdict: 'accept',
        reasons: expect.stringContaining('app_automatic'),
        folder: 'inbox',
    })
})

// A known limit: the filter gets no field after the one that does not fit, and cannot know that
test('a loop header after one field of 70 KiB is not seen', async () => {
    const big = Array.from({ length: 80 }, () => 'a'.repeat(900)).join('\r\n ')
    const subject = await send({
        headers: { 'X-Big': big, 'Auto-Submitted': 'auto-replied' },
    })
    const [arrival] = await arrived(subject)
    expect(arrival.is_automatic).toBe(false)
})

test('a junk mail gets a row, and stays junk', async () => {
    const subject = await send({
        text: 'http://192.0.2.1/x',
        headers: { From: `"boss@other.test" <${SENDER}>`, Date: null, 'Message-ID': null },
    })
    const [arrival] = await arrived(subject)
    expect(arrival.is_automatic).toBe(false)
    expect(await storedMessage(arrival)).toMatchObject({ verdict: 'junk', folder: 'junk' })
})

async function domainId() {
    const domains = await rows(owner, 'mailproto/domains')
    return String(domains.find(row => row.name === 'example.test')?.id)
}

async function group(...users: string[]) {
    const id = newId()
    await insert(owner, 'user_groups', { id, name: `group ${id}` })
    for (const user of users) {
        await insert(owner, 'group_members', { id: newId(), group_id: id, user })
    }
    return id
}

async function reconcile() {
    const answer = await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })
    expect(answer.status).toBe(200)
}

test('a mail to a group gets one row in the mailbox of each member', async () => {
    const first = await clients.signIn('member')
    const second = await clients.signIn('member')
    const id = await group(first.id, second.id)
    await reconcile()
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: 'crew',
        domain: await domainId(),
        group_id: id,
    })

    const subject = await send({ to: 'crew@example.test' })

    const [ofFirst] = await arrived(subject, first)
    const [ofSecond] = await arrived(subject, second)
    expect(ofFirst.mailbox).not.toBe(ofSecond.mailbox)
    expect(ofFirst.id).not.toBe(ofSecond.id)
    expect(ofFirst).toMatchObject({ delivered_address: 'crew@example.test' })
    expect(ofSecond).toMatchObject({ delivered_address: 'crew@example.test' })
})

describe('who reads and writes an arrival', () => {
    const roles = ['owner', 'member', 'reader'] as const
    const mailbox = newId()
    const people: Record<string, SignedInClient> = {}
    const memberRows: Record<string, string> = {}
    let subject = ''
    /** The row of the mail to `rules@`. A test waits for it first, so that "does not read" is not "is not there yet". */
    const theArrival = async () => (await arrived(subject, people.owner))[0]

    async function addMember(who: Record<string, string>, role: string) {
        const id = newId()
        await insert(owner, 'mailproto/members', { id, mailbox, role, ...who })
        return id
    }

    beforeAll(async () => {
        for (const name of [...roles, 'grouped', 'outside', 'left']) {
            people[name] = await clients.signIn('member')
        }
        people.guest = await clients.signIn('guest')
        await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'rules' })
        for (const role of roles) {
            memberRows[role] = await addMember({ user: people[role].id }, role)
        }
        memberRows.left = await addMember({ user: people.left.id }, 'member')
        memberRows.guest = await addMember({ user: people.guest.id }, 'member')
        await addMember({ group_id: await group(people.grouped.id) }, 'member')
        await insert(owner, 'mailproto/addresses', {
            id: newId(),
            local_part: 'rules',
            domain: await domainId(),
            mailbox,
        })
        subject = await send({ to: 'rules@example.test' })
    })

    const seen = async (name: string) =>
        (await rows(people[name], 'mail/arrivals')).filter(row => row.mailbox === mailbox)

    test.each([
        'owner',
        'member',
        'reader',
        'grouped',
        'left',
    ])('the member %s reads it', async name => {
        const { id } = await theArrival()
        expect(await seen(name)).toEqual([expect.objectContaining({ id })])
    })

    test.each(['outside', 'guest'])('%s does not read it', async name => {
        await theArrival()
        expect(await seen(name)).toEqual([])
    })

    test('an owner of the organization who is no member does not read it', async () => {
        await theArrival()
        const all = await rows(owner, 'mail/arrivals')
        expect(all.filter(row => row.mailbox === mailbox)).toEqual([])
    })

    test('a person who left the mailbox does not read it', async () => {
        await theArrival()
        // A manager who is no member cannot read the row, so an owner of the mailbox removes it
        await remove(people.owner, 'mailproto/members', memberRows.left)
        await untilPasses(async () => expect(await seen('left')).toEqual([]))
    })

    test('no client writes an arrival, also not a mailbox owner', async () => {
        const client = people.owner
        const arrival = await theArrival()
        const { _version, _seq, ...fields } = arrival
        await expect(
            insert(client, 'mail/arrivals', { ...fields, id: newId() })
        ).rejects.toMatchObject(denied)
        await expect(
            update(client, 'mail/arrivals', String(arrival.id), { is_automatic: true })
        ).rejects.toMatchObject(denied)
        await expect(remove(client, 'mail/arrivals', String(arrival.id))).rejects.toMatchObject(
            denied
        )
    })
})

// Last: they move the clock, and read the whole log
test('a row older than 30 days goes', async () => {
    const day = 24 * 60 * 60 * 1000
    const old = await send()
    await arrived(old)
    await settleJobs(mail.server)

    await mail.server.clock.advance(20 * day)
    member = await signInSeeded()
    const young = await send()
    await arrived(young)
    await settleJobs(mail.server)

    await mail.server.clock.advance(11 * day)
    await settleJobs(mail.server)

    member = await signInSeeded()
    expect(await arrivalsOf(member, old)).toEqual([])
    expect(await arrivalsOf(member, young)).toHaveLength(1)
})

/** Opens the database file of the server. It passes each rule, so it sees the rows that no person reads. */
function inDatabase<T>(run: (database: DatabaseSync) => T): T {
    const [path] = globSync(join(directory, 'tinycld-jobs-*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return run(database)
    } finally {
        database.close()
    }
}

const rowsOfMailbox = (mailbox: string) =>
    inDatabase(database => {
        const count = database.prepare('SELECT count(*) AS n FROM mail_arrivals WHERE mailbox = ?')
        return Number(count.get(mailbox)?.n)
    })

describe('the rows of a deleted mailbox', () => {
    const mailbox = newId()
    let keeper: SignedInClient
    let former: SignedInClient
    let formerRow = ''

    const seen = async (client: SignedInClient) =>
        (await rows(client, 'mail/arrivals')).filter(row => row.mailbox === mailbox)

    async function join(who: SignedInClient, role: string) {
        const id = newId()
        await insert(owner, 'mailproto/members', { id, mailbox, role, user: who.id })
        return id
    }

    const makeMailbox = () =>
        insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'gone' })

    beforeAll(async () => {
        owner = await clients.signIn('owner')
        keeper = await clients.signIn('member')
        former = await clients.signIn('member')
        await makeMailbox()
        await join(owner, 'owner')
        await join(keeper, 'member')
        formerRow = await join(former, 'member')
        await insert(owner, 'mailproto/addresses', {
            id: newId(),
            local_part: 'gone',
            domain: await domainId(),
            mailbox,
        })
    })

    test('a job deletes them at the delete of the mailbox', async () => {
        const subjects = [await send({ to: 'gone@example.test' })]
        subjects.push(await send({ to: 'gone@example.test' }))
        for (const subject of subjects) await arrived(subject, former)
        await remove(owner, 'mailproto/members', formerRow)
        await untilPasses(async () => expect(await seen(former)).toEqual([]))
        expect(rowsOfMailbox(mailbox)).toBe(2)

        await remove(owner, 'mailproto/mailboxes', mailbox)

        await settleJobs(mail.server)
        expect(rowsOfMailbox(mailbox)).toBe(0)
    })

    // A row as it is between the delete of its mailbox and the run of the job. The test writes it into the database,
    // because no run of the server can hold the job.
    test('no person reads a row that is left, and the daily job deletes it', async () => {
        inDatabase(database =>
            database
                .prepare(
                    `INSERT INTO mail_arrivals (id, message, mailbox, thread, subject, received_at)
                     VALUES (?, ?, ?, ?, ?, ?)`
                )
                .run('left-over', 'left-over', mailbox, 'gone', 'Left over', Date.now())
        )
        for (const person of [keeper, former, owner]) expect(await seen(person)).toEqual([])

        // A manager who makes a mailbox with the same id, and joins it, reads nothing of the old one
        await makeMailbox()
        await join(owner, 'owner')
        expect(await seen(owner)).toEqual([])
        expect(rowsOfMailbox(mailbox)).toBe(1)

        await mail.server.clock.advance(25 * 60 * 60 * 1000)
        await settleJobs(mail.server)
        expect(rowsOfMailbox(mailbox)).toBe(0)
    })
})

test('the log of the server has no subject and no sender of a mail', () => {
    const text = readFileSync(log, 'utf8')
    // The log is there
    expect(text).toContain('INFO')
    expect(text).not.toContain(SUBJECT)
    expect(text).not.toContain('secret.sender')
})
