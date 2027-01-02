// "Delete for good" and "Empty" of Trash and Spam: what the routes of `mailproto` refuse by themselves, and that our rows
// of a deleted message go
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import {
    insert,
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
import { deliver } from '../tests/smtp'
import { fillMailbox } from './mail-fill'

const log = serverLog()

/** Reads the database file: the read rule of `mail/arrivals` hides a row with no message, which is what must not stay. */
function arrivalsOf(mailbox: string) {
    const [path = ''] = globSync(join(log.directory, 'tinycld-jobs-*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return database.prepare('SELECT subject FROM mail_arrivals WHERE mailbox = ?').all(mailbox)
    } finally {
        database.close()
    }
}

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    mail = await startMailServer(settings =>
        log.capture(() => startWithJobs(() => startCoreServer('test', settings)))
    )
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
}, 120_000)

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    log.remove()
})

/** A shared mailbox with one member of each role, and one mail in its Trash. */
async function team() {
    const people = {
        writer: await clients.signIn('member'),
        member: await clients.signIn('member'),
        inGroup: await clients.signIn('member'),
        reader: await clients.signIn('member'),
        inReadingGroup: await clients.signIn('member'),
        outsider: await clients.signIn('admin'),
    }
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const mailbox = newId()
    const local = mailbox.toLowerCase()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: local })
    for (const [role, person] of [
        ['owner', people.writer],
        ['member', people.member],
        ['reader', people.reader],
    ] as const) {
        const row = { id: newId(), mailbox, user: person.id, role }
        await insert(owner, 'mailproto/members', row)
    }
    for (const [role, person] of [
        ['member', people.inGroup],
        ['reader', people.inReadingGroup],
    ] as const) {
        const group = newId()
        await insert(owner, 'user_groups', { id: group, name: `group ${group}` })
        const inGroup = { id: newId(), group_id: group, user: person.id }
        await insert(owner, 'group_members', inGroup)
        const row = { id: newId(), mailbox, group_id: group, role }
        await insert(owner, 'mailproto/members', row)
    }
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain: String(domain?.id),
        mailbox,
    })
    await deliver(mail.smtpPort, {
        from: 'ann@example.test',
        to: `${local}@example.test`,
        subject: 'Old offer',
        text: 'x',
    })
    const of = async (collection: string) =>
        (await rows(people.writer, collection)).filter(row => row.mailbox === mailbox)
    const [state] = await of('mailproto/states')
    const trash = (await of('mailproto/folders')).find(row => row.special === 'trash')
    await update(people.writer, 'mailproto/states', String(state?.id), {
        folder: String(trash?.id),
    })
    await untilPasses(async () => expect(await of('mail/arrivals')).toHaveLength(1))
    return { ...people, mailbox, message: String(state?.message), of }
}

const erase = (as: SignedInClient, message: string) =>
    as.fetch(`/api/mailproto/messages/${message}`, { method: 'DELETE' })

const empty = (as: SignedInClient, mailbox: string) =>
    as.fetch(`/api/mailproto/mailboxes/${mailbox}/empty`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: 'trash' }),
    })

async function refusedFor(who: SignedInClient, box: Awaited<ReturnType<typeof team>>) {
    const answers = [await erase(who, box.message), await empty(who, box.mailbox)]
    expect(answers.map(answer => answer.ok)).toEqual([false, false])
    expect(await box.of('mailproto/messages')).toHaveLength(1)
}

test('a reader and a person who is no member delete and empty nothing', async () => {
    const box = await team()

    await refusedFor(box.reader, box)
    await refusedFor(box.inReadingGroup, box)
    await refusedFor(box.outsider, box)
})

test.each([
    'writer',
    'member',
    'inGroup',
] as const)('%s of the mailbox deletes one message and empties a folder', async who => {
    const one = await team()
    const all = await team()

    expect((await erase(one[who], one.message)).status).toBe(200)
    expect((await empty(all[who], all.mailbox)).status).toBe(200)
    expect(await one.of('mailproto/messages')).toEqual([])
    expect(await all.of('mailproto/messages')).toEqual([])
})

// NOT WANTED. The routes write with full authority and ask no level of a package, and no hook of this package sees who
// called them. This test records it: when the routes refuse these levels, it turns red, and `refusedFor` takes its place
test.each([
    'readonly',
    'none',
])('with the level %s the routes still delete: the server does not ask it', async access => {
    const one = await team()
    const all = await team()
    for (const { writer } of [one, all]) {
        const row = { id: newId(), user: writer.id, pkg: 'mail', access }
        await insert(owner, 'core/org_pkg_access', row)
    }

    expect((await erase(one.writer, one.message)).status).toBe(200)
    expect((await empty(all.writer, all.mailbox)).status).toBe(200)
    expect(await all.of('mailproto/messages')).toEqual([])
})

// The most of one call. Its `before` hooks of each message share one time limit
test('an empty takes 100 messages in one call', async () => {
    const box = await team()
    const [path = ''] = globSync(join(log.directory, 'tinycld-jobs-*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        // Written into the database, as `mail-fill.ts` says: by SMTP and one move each they take minutes
        fillMailbox(database, box.mailbox, 100)
        database
            .prepare(
                `UPDATE mailproto_states SET folder =
                    (SELECT id FROM mailproto_folders WHERE mailbox = ?1 AND special = 'trash')
                WHERE mailbox = ?1`
            )
            .run(box.mailbox)
    } finally {
        database.close()
    }

    const answer = await empty(box.writer, box.mailbox)

    expect(await answer.json()).toMatchObject({ deleted: 100 })
})

test('a delete of one message and an empty take the arrival row too', async () => {
    const one = await team()
    const all = await team()

    expect((await erase(one.writer, one.message)).status).toBe(200)
    expect(await (await empty(all.writer, all.mailbox)).json()).toMatchObject({
        deleted: 1,
        more: false,
    })

    for (const box of [one, all]) {
        expect(await box.of('mailproto/messages')).toEqual([])
        await untilPasses(() => expect(arrivalsOf(box.mailbox)).toEqual([]))
    }
})
