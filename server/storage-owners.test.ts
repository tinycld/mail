// Whose storage a personal mailbox is (`server/storage.ts`): that of its person, and after a removal that of the new
// owner. The total of the organization never changes by a hand-over.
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
    update,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver } from '../tests/smtp'

const MEMBERS = 'mailproto/members'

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

/** The recount runs each hour. */
async function recount() {
    await mail.server.clock.advance(60 * 60_000)
    await settleJobs(mail.server)
}

const counters = () =>
    Object.fromEntries(
        inDatabase(`SELECT entry, bytes FROM core_storage_usage WHERE package = 'mail'`).map(
            row => [String(row.entry), Number(row.bytes)]
        )
    )

const countedFor = (person: SignedInClient) => counters()[`mail:${person.id}`] ?? 0

const total = () => counters()['mail:']

const usedBytes = (mailbox: string) =>
    Number(
        inDatabase('SELECT used_bytes FROM mailproto_mailboxes WHERE id = ?', mailbox)[0]
            ?.used_bytes ?? 0
    )

/** A new sign-in: the hours of the recounts end the session of an earlier one for HTTP. */
async function asOwner(path: string, init: RequestInit) {
    const boss = await clients.signIn('owner')
    const answer = await boss.fetch(path, init)
    expect(answer.status).toBe(200)
}

/** A new user with a personal mailbox that holds one message. */
async function person() {
    const client = await clients.signIn('member')
    await asOwner('/api/mailproto/reconcile', { method: 'POST' })
    const [profile] = inDatabase(
        'SELECT email_name, inbox FROM mailproto_profiles WHERE user = ?',
        client.id
    )
    const mailbox = String(profile?.inbox)
    const before = usedBytes(mailbox)
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: `${String(profile?.email_name)}@example.test`,
        subject: 'A subject',
        text: 'A text.',
    })
    await untilPasses(async () => expect(usedBytes(mailbox)).toBeGreaterThan(before))
    await settleJobs(mail.server)
    return { ...client, mailbox, bytes: usedBytes(mailbox) }
}

async function remove(leaver: SignedInClient, to?: SignedInClient) {
    leaver.connection.close()
    const target = to ? `?transferTo=${to.id}` : ''
    await asOwner(`/api/auth/admin/users/${leaver.id}${target}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    })
}

const addMember = (mailbox: string, user: SignedInClient, role: string) =>
    insert(owner, MEMBERS, { id: newId(), mailbox, user: user.id, role })

test('after a removal the mailbox counts for the new owner, and the total is the same', async () => {
    const leaver = await person()
    const heir = await person()
    await recount()
    expect(countedFor(leaver)).toBe(leaver.bytes)
    const before = total()

    await remove(leaver, heir)
    await recount()

    expect(countedFor(heir)).toBe(heir.bytes + leaver.bytes)
    expect(countedFor(leaver)).toBe(0)
    expect(total()).toBe(before)
})

test('the mailbox of a disabled person counts for that person', async () => {
    const disabled = await person()
    await asOwner(`/api/auth/admin/users/${disabled.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: true }),
    })
    await recount()
    expect(countedFor(disabled)).toBe(disabled.bytes)
})

test('with no new owner, or a guest, the mailbox counts only for the organization', async () => {
    const alone = await person()
    const beforeGuest = await person()
    const guest = await clients.signIn('guest')
    await recount()
    const before = total()

    await remove(alone)
    await remove(beforeGuest, guest)
    await recount()

    expect(countedFor(alone)).toBe(0)
    expect(countedFor(beforeGuest)).toBe(0)
    expect(countedFor(guest)).toBe(0)
    expect(total()).toBe(before)
})

test('an inherited mailbox goes on to a third person, and the second one goes back to 0', async () => {
    const first = await person()
    const second = await person()
    const third = await person()
    await remove(first, second)
    await recount()
    expect(countedFor(second)).toBe(second.bytes + first.bytes)
    const before = total()

    await remove(second, third)
    await recount()

    expect(countedFor(third)).toBe(third.bytes + second.bytes + first.bytes)
    expect(countedFor(second)).toBe(0)
    expect(countedFor(first)).toBe(0)
    expect(total()).toBe(before)
})

test('a mailbox with two owners counts one time, for the first owner row', async () => {
    const leaver = await person()
    // The one who has the later row signed in first: the order is that of the rows, not of the people
    const later = await person()
    const heir = await person()
    await remove(leaver, heir)
    await addMember(leaver.mailbox, later, 'owner')
    await recount()

    expect(countedFor(heir)).toBe(heir.bytes + leaver.bytes)
    expect(countedFor(later)).toBe(later.bytes)
})

test('a row in the mailbox of a live person counts for nobody else', async () => {
    const live = await person()
    const helper = await person()
    await addMember(live.mailbox, helper, 'owner')
    await recount()

    expect(countedFor(live)).toBe(live.bytes)
    expect(countedFor(helper)).toBe(helper.bytes)
})

const change = (user: SignedInClient, values: Row) =>
    asOwner(`/api/auth/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
    })

// A guest reads no mailbox
test('an inherited mailbox counts for the next owner who is not a guest', async () => {
    const leaver = await person()
    const heir = await person()
    const next = await person()
    await remove(leaver, heir)
    await addMember(leaver.mailbox, next, 'owner')
    await change(heir, { role: 'guest' })
    await recount()

    expect(countedFor(next)).toBe(next.bytes + leaver.bytes)
    // The own mailbox of a person who became a guest is still that of the person
    expect(countedFor(heir)).toBe(heir.bytes)
})

test('a member row that is older than the owner row counts nothing', async () => {
    const gone = await person()
    const member = await person()
    const holder = await person()
    await remove(gone)
    await addMember(gone.mailbox, member, 'member')
    await addMember(gone.mailbox, holder, 'owner')
    await recount()

    expect(countedFor(member)).toBe(member.bytes)
    expect(countedFor(holder)).toBe(holder.bytes + gone.bytes)
})

test('an owner row of a group counts for nobody in the group', async () => {
    const gone = await person()
    const grouped = await person()
    await remove(gone)
    const group = newId()
    await insert(owner, 'user_groups', { id: group, name: 'sorters' })
    await insert(owner, 'group_members', { id: newId(), group_id: group, user: grouped.id })
    await insert(owner, MEMBERS, {
        id: newId(),
        mailbox: gone.mailbox,
        group_id: group,
        role: 'owner',
    })
    await recount()

    expect(countedFor(grouped)).toBe(grouped.bytes)
    // The bytes that count for nobody are still in the total
    const [all] = inDatabase('SELECT sum(used_bytes) AS bytes FROM mailproto_mailboxes')
    expect(total()).toBe(Number(all?.bytes))
})

// The rows of a person are read in pages of 100, and the row of the inherited mailbox is after the first one
test('an inherited mailbox is counted after more than 100 other owner rows', async () => {
    const holder = await person()
    const gone = await person()
    const boxes = Array.from({ length: 120 }, () => newId())
    const insertOp = (collection: string, row: Row) => ({
        op: 'insert' as const,
        collection,
        row: { id: newId(), ...row },
    })
    await owner.connection.write(
        boxes.flatMap((id, at) => [
            insertOp('mailproto/mailboxes', { id, kind: 'shared', name: `busy ${at}` }),
            insertOp(MEMBERS, { mailbox: id, user: holder.id, role: 'owner' }),
        ]),
        { jsonFields: new Set<string>() }
    )
    await remove(gone, holder)
    await recount()

    expect(countedFor(holder)).toBe(holder.bytes + gone.bytes)
})

const namedHeirOf = (mailbox: string) =>
    inDatabase('SELECT user FROM mail_heirs WHERE mailbox = ?', mailbox).map(row => row.user)

/** A person whose mailbox has an `owner` row of an admin, which is older than each row of a later removal. */
async function withAdmin() {
    const leaver = await person()
    const admin = await person()
    await addMember(leaver.mailbox, admin, 'owner')
    return { leaver, admin }
}

test('the bytes count for the new owner of the removal, not for an admin who was an owner before', async () => {
    const { leaver, admin } = await withAdmin()
    const heir = await person()
    await remove(leaver, heir)
    await recount()

    expect(countedFor(heir)).toBe(heir.bytes + leaver.bytes)
    expect(countedFor(admin)).toBe(admin.bytes)
    expect(namedHeirOf(leaver.mailbox)).toEqual([heir.id])
})

test('a new owner who was an owner of the mailbox already gets the bytes', async () => {
    const { leaver, admin } = await withAdmin()
    const heir = await person()
    await addMember(leaver.mailbox, heir, 'owner')
    await remove(leaver, heir)
    await recount()

    expect(countedFor(heir)).toBe(heir.bytes + leaver.bytes)
    expect(countedFor(admin)).toBe(admin.bytes)
})

test('the removal of another owner does not move the bytes from the new owner', async () => {
    const { leaver, admin } = await withAdmin()
    const heir = await person()
    const successor = await person()
    await remove(leaver, heir)
    await remove(admin, successor)
    await recount()

    expect(countedFor(heir)).toBe(heir.bytes + leaver.bytes)
    expect(countedFor(successor)).toBe(successor.bytes + admin.bytes)
})

test('a named owner who can no longer count is replaced at a later removal', async () => {
    const { leaver, admin } = await withAdmin()
    const heir = await person()
    const successor = await person()
    await remove(leaver, heir)
    await change(heir, { role: 'guest' })
    await remove(admin, successor)
    await change(heir, { role: 'member' })
    await recount()

    expect(countedFor(successor)).toBe(successor.bytes + admin.bytes + leaver.bytes)
    expect(countedFor(heir)).toBe(heir.bytes)
})

test('a dry run of a removal names nobody', async () => {
    const leaver = await person()
    const heir = await person()
    await asOwner(`/api/auth/admin/users/${leaver.id}?transferTo=${heir.id}&dryRun=true`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    })

    expect(namedHeirOf(leaver.mailbox)).toEqual([])
})

test('a second hand-over names the next new owner', async () => {
    const { leaver, admin } = await withAdmin()
    const heir = await person()
    const third = await person()
    await remove(leaver, heir)
    await remove(heir, third)
    await recount()

    expect(countedFor(third)).toBe(third.bytes + heir.bytes + leaver.bytes)
    expect(countedFor(admin)).toBe(admin.bytes)
    expect(namedHeirOf(leaver.mailbox)).toEqual([third.id])
})

interface Lost {
    mailbox: string
    heir: SignedInClient
    admin: SignedInClient
}

test.each([
    [
        'is a reader now',
        async ({ mailbox, heir, admin }: Lost) => {
            const [row] = inDatabase(
                'SELECT id FROM mailproto_members WHERE mailbox = ? AND user = ?',
                mailbox,
                heir.id
            )
            // Only a member of the mailbox writes its rows
            await update(admin, MEMBERS, String(row?.id), { role: 'reader' })
        },
    ],
    ['is a guest now', ({ heir }: Lost) => change(heir, { role: 'guest' })],
    ['was removed with no new owner', ({ heir }: Lost) => remove(heir)],
])('when the named owner %s, the oldest owner row decides', async (_, lose) => {
    const { leaver, admin } = await withAdmin()
    const heir = await person()
    await remove(leaver, heir)
    await lose({ mailbox: leaver.mailbox, heir, admin })
    await recount()

    expect(countedFor(admin)).toBe(admin.bytes + leaver.bytes)
})

// Only the server reads and writes the collection
test('no user reads or writes the named owners', async () => {
    const leaver = await person()
    const heir = await person()
    await remove(leaver, heir)
    expect(namedHeirOf(leaver.mailbox)).toEqual([heir.id])

    for (const client of [owner, heir]) {
        expect(await rows(client, 'mail/heirs')).toEqual([])
    }
    const row = { id: newId(), mailbox: newId(), user: owner.id }
    await expect(insert(owner, 'mail/heirs', row)).rejects.toMatchObject({ code: 'rule_denied' })
})

test('a member and a reader of the mailbox of a removed person count nothing', async () => {
    const gone = await person()
    const member = await person()
    const reader = await person()
    await remove(gone)
    await addMember(gone.mailbox, member, 'member')
    await addMember(gone.mailbox, reader, 'reader')
    await recount()

    expect(countedFor(member)).toBe(member.bytes)
    expect(countedFor(reader)).toBe(reader.bytes)
    expect(countedFor(gone)).toBe(0)
})
