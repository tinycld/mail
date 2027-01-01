// What the actions of a thread write: the state rows of `mailproto`, in one write. The screens hide them from a person who
// must not write, and the server refuses the same write from another client
import { newId, type Row, type WriteOp } from '@ferrobase/client'
import {
    denied,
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
import { deliver } from '../tests/smtp'

const STATES = 'mailproto/states'
// The long thread that one action must change in one write
const MESSAGES = 300

let address: string
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let writer: SignedInClient
let reader: SignedInClient
let mailbox: string
let folders: Row[]

beforeAll(async () => {
    mail = await startMailServer(settings => startWithJobs(() => startCoreServer('test', settings)))
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
    const domains = await rows(owner, 'mailproto/domains')
    const domain = String(domains.find(row => row.name === 'example.test')?.id)
    writer = await clients.signIn('member')
    reader = await clients.signIn('member')
    mailbox = newId()
    const local = mailbox.toLowerCase()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: local })
    for (const [user, role] of [
        [owner, 'owner'],
        [writer, 'member'],
        [reader, 'reader'],
    ] as const) {
        await insert(owner, 'mailproto/members', { id: newId(), mailbox, user: user.id, role })
    }
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain,
        mailbox,
    })
    address = `${local}@example.test`
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

let thread: Promise<void> | undefined

/** One thread of `MESSAGES` messages, made by the first test that asks: a wait works only inside a test. */
function longThread() {
    thread ??= deliverThread()
    return thread
}

async function deliverThread() {
    const root = `<root-${mailbox.toLowerCase()}@example.test>`
    for (let n = 0; n < MESSAGES; n += 1) {
        await deliver(mail.smtpPort, {
            from: 'sender@example.test',
            to: address,
            subject: n === 0 ? 'A subject' : 'Re: A subject',
            text: 'A text.',
            headers:
                n === 0 ? { 'Message-ID': root } : { 'In-Reply-To': root, References: root },
        })
    }
    await untilPasses(async () => expect(await stateRows()).toHaveLength(MESSAGES))
    await settleJobs(mail.server)
    folders = await rows(owner, 'mailproto/folders')
}

const stateRows = async () =>
    (await rows(owner, STATES)).filter(row => row.mailbox === mailbox)

const folderId = (special: string) =>
    String(folders.find(row => row.mailbox === mailbox && row.special === special)?.id)

const opsOf = async (set: () => Record<string, unknown>): Promise<WriteOp[]> =>
    (await stateRows()).map(row => ({
        op: 'update',
        collection: STATES,
        id: String(row.id),
        set: set(),
    }))

const values = async () =>
    (await stateRows()).map(({ id, folder, seen, flagged }) => ({ id, folder, seen, flagged }))

test('a reader of the mailbox writes no state', async () => {
    await longThread()
    const before = await values()
    for (const set of [{ seen: true }, { flagged: true }, { folder: folderId('trash') }]) {
        await expect(reader.connection.write(await opsOf(() => set))).rejects.toMatchObject(denied)
    }
    expect(await values()).toEqual(before)
})

test('a person with the level readonly writes no state', async () => {
    await insert(owner, 'core/org_pkg_access', {
        id: newId(),
        user: writer.id,
        pkg: 'mail',
        access: 'readonly',
    })
    const before = await values()
    const ops = await opsOf(() => ({ folder: folderId('archive') }))
    await expect(writer.connection.write(ops)).rejects.toMatchObject({
        reason: 'package_read_only',
    })
    expect(await values()).toEqual(before)
})

test('one write moves a thread, and a write with one row that it cannot move writes nothing', async () => {
    const all = await opsOf(() => ({ folder: folderId('archive') }))
    const before = await values()
    const [first, ...others] = all
    const drafts = { ...first, set: { folder: folderId('drafts') } } as WriteOp
    await expect(owner.connection.write([...others, drafts])).rejects.toThrow()
    expect(await values()).toEqual(before)

    await owner.connection.write(all)
    expect((await stateRows()).every(row => row.folder === folderId('archive'))).toBe(true)
})
