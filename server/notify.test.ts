// New mail gives one notification for each person and window of 2 minutes. The test moves the clock of the server.
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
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
import { deliver, type Mail } from '../tests/smtp'

const SUBJECT = 'SECRETSUBJECT'
const SENDER = 'secret.sender@example.test'
const WINDOW_MS = 120_000

const log = serverLog()
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    mail = await startMailServer(settings =>
        // The test moves the clock past the life of an access token
        log.capture(() =>
            startWithJobs(() =>
                startCoreServer('test', { ...settings, 'auth.accessTokenSeconds': '3600' })
            )
        )
    )
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    log.remove()
})

async function adminPatch(id: string, values: Row) {
    const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
    })
    expect(answer.status).toBe(200)
}

async function reconcile() {
    expect((await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })).status).toBe(200)
}

/** A new member of the organization, with a personal mailbox. */
async function person() {
    const client = await clients.signIn('member')
    await reconcile()
    const profile = (await rows(owner, 'mailproto/profiles')).find(row => row.user === client.id)
    return {
        ...client,
        mailbox: String(profile?.inbox),
        address: `${profile?.email_name}@example.test`,
    }
}

type Person = Awaited<ReturnType<typeof person>>

let sent = 0
async function send(to: Person, changes: Partial<Mail> = {}) {
    sent += 1
    const subject = `${SUBJECT} ${sent}`
    await deliver(mail.smtpPort, {
        from: SENDER,
        to: to.address,
        subject,
        text: 'A text.',
        ...changes,
    })
    return subject
}

async function arrived(reader: Person, ...subjects: string[]) {
    await untilPasses(async () => {
        const found = (await rows(reader, 'mail/arrivals')).map(row => row.subject)
        expect(found).toEqual(expect.arrayContaining(subjects))
    })
}

/** Ends each window that is open, and runs the jobs of the notifications. */
const endWindows = () => mail.server.jobs.drain({ withinMs: WINDOW_MS + 30_000 })

async function notices(reader: SignedInClient) {
    const found = await rows(reader, 'core/notifications')
    return found.filter(row => row.type === 'mail_new_message')
}

const titles = async (reader: SignedInClient) => (await notices(reader)).map(row => row.title)

async function stateOf(reader: Person, subject: string) {
    const arrival = (await rows(reader, 'mail/arrivals')).find(row => row.subject === subject)
    const state = (await rows(reader, 'mailproto/states')).find(
        row => row.message === arrival?.message
    )
    return { message: String(arrival?.message), thread: String(arrival?.thread), state }
}

test('one mail gives its sender, subject and link, and not before the window ends', async () => {
    const reader = await person()
    const subject = await send(reader)
    await arrived(reader, subject)
    await mail.server.jobs.idle()
    expect(await notices(reader)).toEqual([])

    await endWindows()
    const { message, thread } = await stateOf(reader, subject)
    expect(await notices(reader)).toEqual([
        expect.objectContaining({
            title: `New mail from ${SENDER}`,
            body: subject,
            path: `/a/mail/${thread}?message=${message}`,
            record_id: message,
        }),
    ])
})

test('a window gives one count, and the next window a notification of its own', async () => {
    const reader = await person()
    await arrived(reader, await send(reader), await send(reader))
    await endWindows()
    expect(await titles(reader)).toEqual(['You have 2 new messages'])

    await arrived(reader, await send(reader))
    await endWindows()
    expect(await titles(reader)).toHaveLength(2)
})

test('a message that was moved, read or sent by the person gives none', async () => {
    const reader = await person()
    const read = await send(reader)
    const moved = await send(reader)
    const own = await send(reader, { from: reader.address })
    await arrived(reader, read, moved, own)
    const readState = await stateOf(reader, read)
    await update(reader, 'mailproto/states', String(readState.state?.id), { seen: true })
    const movedState = await stateOf(reader, moved)
    const trash = (await rows(reader, 'mailproto/folders')).find(
        row => row.mailbox === reader.mailbox && row.special === 'trash'
    )
    await update(reader, 'mailproto/states', String(movedState.state?.id), {
        folder: String(trash?.id),
    })

    await endWindows()
    expect(await notices(reader)).toEqual([])
})

async function move(reader: Person, subject: string, special: 'inbox' | 'junk') {
    const { state } = await stateOf(reader, subject)
    const folder = (await rows(reader, 'mailproto/folders')).find(
        row => row.mailbox === state?.mailbox && row.special === special
    )
    await update(reader, 'mailproto/states', String(state?.id), { folder: String(folder?.id) })
}

test('a mail that moved to junk, or is marked as deleted, gives none', async () => {
    const reader = await person()
    const junk = await send(reader)
    const deleted = await send(reader)
    await arrived(reader, junk, deleted)
    await move(reader, junk, 'junk')
    const { state } = await stateOf(reader, deleted)
    await update(reader, 'mailproto/states', String(state?.id), { deleted: true })

    await endWindows()
    expect(await notices(reader)).toEqual([])
})

test('a mail with the verdict junk gives none, also back in the inbox', async () => {
    const reader = await person()
    // No date, no id, a name that holds an address of another domain and a program as a file: above the junk score of
    // the built-in filter of `mailproto`
    const subject = await send(reader, {
        headers: { From: `"bank@example.org" <${SENDER}>`, Date: null, 'Message-ID': null },
        attachments: [{ name: 'setup.exe', type: 'application/octet-stream', content: 'x' }],
    })
    await arrived(reader, subject)
    const arrival = (await rows(reader, 'mail/arrivals')).find(row => row.subject === subject)
    const message = (await rows(reader, 'mailproto/messages')).find(
        row => row.id === arrival?.message
    )
    expect(message?.verdict).toBe('junk')
    await move(reader, subject, 'inbox')

    await endWindows()
    expect(await notices(reader)).toEqual([])
})

test('a mail that is deleted for good inside the window gives none', async () => {
    const reader = await person()
    const team = await shared([reader])
    const subject = await toTeam(team)
    await arrived(reader, subject)
    const { message } = await stateOf(reader, subject)
    // The one function that removes the row of a message takes the whole mailbox
    const name = team.address.split('@')[0]
    await owner.connection.call('mail.deleteMailbox', { mailbox: team.mailbox, name })
    await mail.server.jobs.idle()
    await untilPasses(async () => {
        const left = await rows(owner, 'mailproto/messages')
        expect(left.map(row => row.id)).not.toContain(message)
    })

    await endWindows()
    expect(await notices(reader)).toEqual([])
    expect(noticeRows(message)).toBe(0)
})

test('many mails give one notification about the mailbox, which goes with the mailbox', async () => {
    const [stays, goes] = [await person(), await person()]
    const team = await shared([stays, goes])
    const subjects = [await toTeam(team), await toTeam(team)]
    await arrived(stays, ...subjects)
    await endWindows()
    const local = team.address.split('@')[0]
    const expected = expect.objectContaining({
        title: 'You have 2 new messages',
        body: local,
        path: `/a/mail?mailbox=${team.mailbox}&folder=inbox`,
        record_collection: 'mailproto/mailboxes',
        record_id: team.mailbox,
    })
    expect(await notices(stays)).toEqual([expected])
    expect(await notices(goes)).toEqual([expected])

    await remove(owner, 'mailproto/members', String(team.members.get(goes.id)))
    await mail.server.jobs.drain({ withinMs: 60_000 })
    await untilPasses(async () => expect(await notices(goes)).toEqual([]))
    expect(await notices(stays)).toHaveLength(1)

    await owner.connection.call('mail.deleteMailbox', { mailbox: team.mailbox, name: local })
    await mail.server.jobs.drain({ withinMs: 60_000 })
    await untilPasses(async () => expect(await notices(stays)).toEqual([]))
})

/** A shared mailbox with these people: direct members, and the members of one group. */
async function shared(direct: Person[], grouped: Person[] = []) {
    const mailbox = newId()
    const local = `team-${mailbox.toLowerCase()}`
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: local })
    const [domain] = await rows(owner, 'mailproto/domains')
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain: domain.id,
        mailbox,
    })
    const members = new Map<string, string>()
    for (const [at, who] of [owner, ...direct].entries()) {
        const id = newId()
        members.set(who.id, id)
        const role = at === 0 ? 'owner' : 'member'
        await insert(owner, 'mailproto/members', { id, mailbox, user: who.id, role })
    }
    const group = newId()
    if (grouped.length > 0) {
        await insert(owner, 'user_groups', { id: group, name: group })
        for (const { id } of grouped) {
            await insert(owner, 'group_members', { id: newId(), group_id: group, user: id })
        }
        await insert(owner, 'mailproto/members', {
            id: newId(),
            mailbox,
            group_id: group,
            role: 'member',
        })
    }
    return { mailbox, address: `${local}@example.test`, members, group }
}

const toTeam = (team: { address: string }) => send(team as Person)

const subjectsTo = async (reader: Person) => (await notices(reader)).map(row => row.body)

test('each member gets one, also through a group; a switched off, disabled or refused one none', async () => {
    const [direct, grouped, off, disabled, refused, guest, outsider] = [
        await person(),
        await person(),
        await person(),
        await person(),
        await person(),
        await person(),
        await person(),
    ]
    const team = await shared([direct, off, disabled, refused, guest], [grouped])
    const subject = await toTeam(team)
    await arrived(direct, subject)
    await insert(off, 'core/user_preferences', {
        id: newId(),
        app: 'notifications',
        name: 'off:mail_new_message',
        user: off.id,
        value: true,
    })
    await insert(owner, 'core/org_pkg_access', {
        id: newId(),
        user: refused.id,
        pkg: 'mail',
        access: 'none',
    })
    // The server ends the session of each
    guest.connection.close()
    disabled.connection.close()
    await adminPatch(guest.id, { role: 'guest' })
    await adminPatch(disabled.id, { disabled: true })

    await endWindows()
    expect(await subjectsTo(direct)).toEqual([subject])
    expect(await subjectsTo(grouped)).toEqual([subject])
    expect(await subjectsTo(off)).toEqual([])
    expect(await subjectsTo(outsider)).toEqual([])
    // A guest and a disabled user cannot sign in to read their rows, so the owner reads the log of core
    for (const { id } of [refused, disabled, guest]) {
        expect(await notifiedUsers(subject)).not.toContain(id)
    }
})

/** Reads the database file: nobody reads the rows of another person, and `mail/notices` has no rule. */
function inDatabase(sql: string, ...values: string[]) {
    const [path = ''] = globSync(join(log.directory, 'tinycld-jobs-*/*/db/data.sqlite'))
    const database = new DatabaseSync(path, { readOnly: true })
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return database.prepare(sql).all(...values)
    } finally {
        database.close()
    }
}

const notifiedUsers = (body: string) =>
    inDatabase('SELECT user FROM core_notifications WHERE body = ?', body).map(row =>
        String(row.user)
    )

const noticeRows = (id: string) => inDatabase('SELECT id FROM mail_notices WHERE id = ?', id).length

test('a person who loses the mailbox inside the window gets none', async () => {
    const [stays, goes] = [await person(), await person()]
    const team = await shared([stays, goes])
    const subject = await toTeam(team)
    await arrived(stays, subject)
    await remove(owner, 'mailproto/members', String(team.members.get(goes.id)))

    await endWindows()
    expect(await subjectsTo(stays)).toEqual([subject])
    expect(await subjectsTo(goes)).toEqual([])
})

test('a person who loses the mailbox later loses the notification', async () => {
    const [stays, goes, grouped] = [await person(), await person(), await person()]
    const team = await shared([stays, goes], [grouped])
    const subject = await toTeam(team)
    await arrived(stays, subject)
    await endWindows()
    expect(await subjectsTo(goes)).toEqual([subject])
    expect(await subjectsTo(grouped)).toEqual([subject])

    await remove(owner, 'mailproto/members', String(team.members.get(goes.id)))
    const membership = (await rows(owner, 'group_members')).find(row => row.user === grouped.id)
    await remove(owner, 'group_members', String(membership?.id))

    await mail.server.jobs.drain({ withinMs: 60_000 })
    await untilPasses(async () => {
        expect(await subjectsTo(goes)).toEqual([])
        expect(await subjectsTo(grouped)).toEqual([])
    })
    expect(await subjectsTo(stays)).toEqual([subject])
})

test('a message that goes for good takes its notification and its row', async () => {
    const reader = await person()
    const team = await shared([reader])
    const subject = await toTeam(team)
    await arrived(reader, subject)
    await endWindows()
    expect(await subjectsTo(reader)).toEqual([subject])
    const { message } = await stateOf(reader, subject)
    expect(noticeRows(message)).toBe(1)

    const name = team.address.split('@')[0]
    await owner.connection.call('mail.deleteMailbox', { mailbox: team.mailbox, name })

    await mail.server.jobs.drain({ withinMs: 60_000 })
    // The delete takes the members first, and the job of a lost mailbox takes the row
    await untilPasses(() => expect(noticeRows(message)).toBe(0))
    expect(await subjectsTo(reader)).toEqual([])
})

// At once, and not at the daily pass: the notification has the sender and the subject
test('a message that a member deletes for good takes its notification and its row', async () => {
    const reader = await person()
    const team = await shared([reader])
    const subject = await toTeam(team)
    await arrived(reader, subject)
    await endWindows()
    expect(await subjectsTo(reader)).toEqual([subject])
    const { message } = await stateOf(reader, subject)

    const answer = await reader.fetch(`/api/mailproto/messages/${message}`, { method: 'DELETE' })
    expect(answer.status).toBe(200)

    await mail.server.jobs.drain({ withinMs: 60_000 })
    await untilPasses(() => expect(noticeRows(message)).toBe(0))
    expect(await subjectsTo(reader)).toEqual([])
})

test('the daily pass keeps the notification of a mail that is there', async () => {
    const reader = await person()
    const subject = await send(reader)
    await arrived(reader, subject)
    await endWindows()
    const { message } = await stateOf(reader, subject)
    await mail.server.cron.run('mail', 'mail-notify-orphans')
    await mail.server.jobs.idle()
    expect(await subjectsTo(reader)).toEqual([subject])
    expect(noticeRows(message)).toBe(1)
})

test('known senders only: with no address book, each sender is known', async () => {
    const reader = await person()
    await insert(reader, 'mail/settings', {
        id: reader.id,
        user: reader.id,
        important_only: true,
    })
    const subject = await send(reader)
    await arrived(reader, subject)
    await endWindows()
    expect(await subjectsTo(reader)).toEqual([subject])
})

test('no log line has a subject or a sender', () => {
    expect(log.read()).not.toContain(SUBJECT)
    expect(log.read()).not.toContain('secret.sender')
})
