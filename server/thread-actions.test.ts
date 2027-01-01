// What the actions of a thread write: the state rows of `mailproto`, in one write. The screens hide them from a person who
// must not write, and the server refuses the same write from another client. Each action of the screens is here at the
// most rows that one write gets, through the code of the app: its planner, `changeStates` and `writeStates`
import { newId, type Row, type WriteOp } from '@ferrobase/client'
import { openDb } from '@tinycld/core/client/lib/data'
import type { Session } from '@tinycld/core/client/lib/session'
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
import { changeStates } from '../lib/change-states'
import {
    type ActionBox,
    moveChanges,
    type RowChange,
    type RowValues,
    type StateRow,
    seenChanges,
    starChanges,
    undoChanges,
} from '../lib/rows-to-change'
import { writeStates } from '../lib/write-states'
import mailproto from '../shared/mailproto'
import { MOST_STATES_IN_A_WRITE } from '../shared/write-limits'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliverAll, type Mail } from '../tests/smtp'

const STATES = 'mailproto/states'
const MESSAGES = MOST_STATES_IN_A_WRITE
// The server takes few connections from one address in a short time
const CONNECTIONS = 4

let address: string
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let writer: SignedInClient
let reader: SignedInClient
let actor: { id: string; token: string }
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
    actor = await mail.server.signIn({ role: 'owner' })
    mailbox = newId()
    const local = mailbox.toLowerCase()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: local })
    for (const [user, role] of [
        [owner, 'owner'],
        [actor, 'owner'],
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
    await deliverInbox()
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
})

let inbox: Promise<void> | undefined

/** The rows of the mails, waited for one time by the first test that asks: a wait works only inside a test. */
function fullInbox() {
    inbox ??= arrived()
    return inbox
}

async function arrived() {
    await untilPasses(async () => expect(await stateRows()).toHaveLength(MESSAGES))
    await settleJobs(mail.server)
    folders = await rows(owner, 'mailproto/folders')
}

/** `MESSAGES` mails by SMTP, in `beforeAll`: it takes longer than one test has. */
async function deliverInbox() {
    // One thread for each mail: a star marks one message of a thread, so only then does it write each row
    const mails: Mail[] = Array.from({ length: MESSAGES }, (_, n) => ({
        from: 'sender@example.test',
        to: address,
        subject: `Mail ${n}`,
        text: 'A text.',
    }))
    const each = Math.ceil(MESSAGES / CONNECTIONS)
    await Promise.all(
        Array.from({ length: CONNECTIONS }, (_, n) =>
            deliverAll(mail.smtpPort, mails.slice(n * each, (n + 1) * each))
        )
    )
}

const stateRows = async () => (await rows(owner, STATES)).filter(row => row.mailbox === mailbox)

const folderId = (special: string) =>
    String(folders.find(row => row.mailbox === mailbox && row.special === special)?.id)

const opsOf = async (set: () => Row): Promise<WriteOp[]> =>
    (await stateRows()).map(row => ({
        op: 'update',
        collection: STATES,
        id: String(row.id),
        set: set(),
    }))

const values = async () =>
    (await stateRows()).map(({ id, folder, seen, flagged }) => ({ id, folder, seen, flagged }))

test('a reader of the mailbox writes no state', async () => {
    await fullInbox()
    const before = await values()
    const writes: Row[] = [{ seen: true }, { flagged: true }, { folder: folderId('trash') }]
    for (const set of writes) {
        await expect(reader.connection.write(await opsOf(() => set))).rejects.toMatchObject(denied)
    }
    expect(await values()).toEqual(before)
})

/** Runs one action as the screens do, and gives its changes after it saw that they are one full write and stored. */
async function action(plan: (found: StateRow[], boxes: ActionBox[]) => RowChange[]) {
    await fullInbox()
    const own = folders.filter(row => row.mailbox === mailbox && row.special)
    const boxes: ActionBox[] = [
        {
            id: mailbox,
            folders: Object.fromEntries(own.map(row => [String(row.special), String(row.id)])),
        },
    ]
    const threads = (await stateRows()).map(row => String(row.thread))
    const db = openDb(
        { url: mail.server.url, auth: (() => actor.token) as unknown as Session['auth'] },
        actor.id
    )
    const written: number[] = []
    try {
        const changes = await changeStates(
            {
                states: db.context.collection({
                    package: 'mailproto',
                    collection: mailproto.states,
                }),
                connection: db.connection,
                runs: { mustWait: () => false, start: () => {}, end: () => {} },
                progress: () => {},
                write: async (states, part) => {
                    written.push(part.length)
                    await writeStates(states, part)
                },
            },
            { threads, plan: found => plan(found, boxes) }
        )
        expect(written).toEqual([MOST_STATES_IN_A_WRITE])
        const stored = new Map((await stateRows()).map(row => [row.id, row]))
        const wrong = changes.filter(change =>
            Object.entries(change.set).some(
                ([key, value]) => stored.get(change.id)?.[key as keyof RowValues] !== value
            )
        )
        expect(wrong).toEqual([])
        return changes
    } finally {
        db.close()
    }
}

test('read and unread, each in one write', async () => {
    await action((found, boxes) => seenChanges(found, 'inbox', true, boxes))
    await action((found, boxes) => seenChanges(found, 'inbox', false, boxes))
})

test('star and unstar, each in one write', async () => {
    await action((found, boxes) => starChanges(found, 'inbox', true, boxes))
    await action((found, boxes) => starChanges(found, 'inbox', false, boxes))
})

test('archive, and the write of its Undo, each in one write', async () => {
    const done = await action((found, boxes) => moveChanges(found, 'inbox', 'archive', boxes))
    await action(found => undoChanges(found, done))
    expect((await stateRows()).every(row => row.folder === folderId('inbox'))).toBe(true)
})

test('trash, junk and back to the inbox, each in one write', async () => {
    await action((found, boxes) => moveChanges(found, 'inbox', 'trash', boxes))
    await action((found, boxes) => moveChanges(found, 'trash', 'inbox', boxes))
    await action((found, boxes) => moveChanges(found, 'inbox', 'junk', boxes))
    await action((found, boxes) => moveChanges(found, 'junk', 'inbox', boxes))
})

test('a person with the level readonly writes no state', async () => {
    await fullInbox()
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

test('a write with one row that it cannot move writes nothing', async () => {
    await fullInbox()
    const all = await opsOf(() => ({ folder: folderId('archive') }))
    const before = await values()
    const [first, ...others] = all
    const drafts = { ...first, set: { folder: folderId('drafts') } } as WriteOp
    await expect(owner.connection.write([...others, drafts])).rejects.toThrow()
    expect(await values()).toEqual(before)
})
