// What Mail does when no package keeps an address book. The installed set of the app can have one, so the server of this
// test is a copy of the app with core and this package only.
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    makeFeatureApp,
    rows,
    type ScratchApp,
    type SignedInClient,
    settleJobs,
    startWithJobs,
    testClients,
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

const SENDER = 'ann@example.test'
const WINDOW_MS = 120_000

let app: ScratchApp
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    app = makeFeatureApp(join(import.meta.dirname, '..'))
    mail = await startMailServer(settings =>
        startWithJobs(() =>
            startServer({
                app: app.dir,
                binary: app.binary,
                env: 'test',
                // A test moves the clock past the life of an access token
                settings: { ...settings, 'auth.accessTokenSeconds': '3600' },
            })
        )
    )
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    app?.remove()
})

/** A new member of the organization, with a personal mailbox. */
async function newPerson() {
    const client = await clients.signIn('member')
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
    await settleJobs(mail.server)
    const profiles = await rows(client, 'mailproto/profiles')
    const name = profiles.find(row => row.user === client.id)?.email_name
    return { ...client, address: `${String(name)}@example.test` }
}

/** Delivers one mail, and waits for its arrival row. */
async function send(reader: SignedInClient, to: string, subject: string) {
    await deliver(mail.smtpPort, { from: SENDER, to, subject, text: 'A text.' })
    await untilPasses(async () => {
        const arrivals = await rows(reader, 'mail/arrivals')
        expect(arrivals.map(row => row.subject)).toContain(subject)
    })
}

test('known senders only: with no address book, each sender is known', async () => {
    const reader = await newPerson()
    await insert(reader, 'mail/settings', {
        id: reader.id,
        user: reader.id,
        important_only: true,
    })

    await send(reader, reader.address, 'Known')
    // Ends the window of the mailbox, and runs the jobs of the notification
    await mail.server.jobs.drain({ withinMs: WINDOW_MS + 30_000 })

    const notices = await rows(reader, 'core/notifications')
    expect(notices.filter(row => row.type === 'mail_new_message').map(row => row.body)).toEqual([
        'Known',
    ])
})

async function makeRule(client: SignedInClient, action: string, op: string) {
    const id = newId()
    await insert(client, 'core/rules', {
        id,
        name: 'rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: 'mail:message-received',
        conditions: {
            match: 'all',
            groups: [{ match: 'all', conditions: [{ field: 'fields.sender_in_contacts', op }] }],
        },
        actions: [{ uid: newId(), ref: action, params: {} }],
    })
    return id
}

// Nothing knows the answer. It is not "no"
test('an unknown "sender is in my contacts" matches neither way', async () => {
    const person = await newPerson()
    const yes = await makeRule(person, 'mail:star-message', 'is_true')
    const no = await makeRule(person, 'mail:mark-as-read', 'is_false')

    await send(person, person.address, 'Unknown')
    await settleJobs(mail.server)

    const runs: Row[] = await rows(person, 'core/rule_runs')
    for (const rule of [yes, no]) {
        expect(runs.filter(run => run.rule === rule)).toMatchObject([
            { matched: false, error: null, results: [] },
        ])
    }
    const states = await rows(person, 'mailproto/states')
    const folders: Row[] = await rows(person, 'mailproto/folders')
    const special = (id: unknown) => folders.find(folder => folder.id === id)?.special
    expect(states.map(state => ({ ...state, folder: special(state.folder) }))).toMatchObject([
        { folder: 'inbox', seen: false, flagged: false },
    ])
})
