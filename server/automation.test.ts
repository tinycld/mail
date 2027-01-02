// The rules on received mail, over SMTP. Each mail goes to 127.0.0.1, and the only domain is `example.test`.
//
// A change "between the arrival and the run": the event of an arrival starts the rules of the organization first, and the
// actions of all its rules run one after the other. So a rule of the organization that posts to a web server of this test
// holds the other rules back, and the test makes its change there.
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { globSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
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
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { serverLog } from '../tests/server-log'
import { deliver, type Mail } from '../tests/smtp'

const SENDER = 'ann@example.test'
const TRIGGER = 'mail:message-received'

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let domain: string

/** What to do when the web server of the test gets a post, by its path. */
const onPost = new Map<string, () => Promise<unknown>>()
const posted: string[] = []
const web = createServer(async (request, response) => {
    const path = request.url ?? ''
    for await (const _chunk of request);
    posted.push(path)
    await onPost.get(path)?.()
    response.end()
})

const log = serverLog()

/** Reads the database file: only the author of a rule of a person reads its runs, and this one can be removed. */
function runCount(rule: string) {
    const [path = ''] = globSync(join(log.directory, 'tinycld-jobs-*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        const sql = 'SELECT count(*) AS n FROM core_rule_runs WHERE rule = ?'
        return Number(database.prepare(sql).get(rule)?.n)
    } finally {
        database.close()
    }
}

beforeAll(async () => {
    web.listen(0, '127.0.0.1')
    await once(web, 'listening')
    const before = process.env.FERROBASE_FETCH_ALLOW_CIDR
    process.env.FERROBASE_FETCH_ALLOW_CIDR = '127.0.0.1/32'
    try {
        mail = await startMailServer(settings =>
            log.capture(() => startWithJobs(() => startCoreServer('test', settings)))
        )
    } finally {
        if (before === undefined) delete process.env.FERROBASE_FETCH_ALLOW_CIDR
        else process.env.FERROBASE_FETCH_ALLOW_CIDR = before
    }
    clients = testClients(mail.server)
    owner = await clients.signIn('owner')
    await reconcile()
    domain = String(
        (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')?.id
    )
})

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    web.close()
    log.remove()
})

async function reconcile() {
    const answer = await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })
    expect(answer.status).toBe(200)
    await settleJobs(mail.server)
}

interface Person extends SignedInClient {
    address: string
}

/** A new person with a personal mailbox. */
async function newPerson(): Promise<Person> {
    const client = await clients.signIn('member')
    await reconcile()
    const profiles = await rows(client, 'mailproto/profiles')
    const name = profiles.find(row => row.user === client.id)?.email_name
    return { ...client, address: `${String(name)}@example.test` }
}

const addMember = (mailbox: string, values: Row) =>
    insert(owner, 'mailproto/members', { id: newId(), mailbox, role: 'member', ...values })

/** A shared mailbox that the app owner owns, with these members. */
async function newShared(...members: SignedInClient[]) {
    const id = newId()
    const local = `team-${id.slice(-8).toLowerCase()}`
    await insert(owner, 'mailproto/mailboxes', { id, kind: 'shared', name: local })
    await addMember(id, { user: owner.id, role: 'owner' })
    for (const member of members) await addMember(id, { user: member.id })
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain,
        mailbox: id,
    })
    await reconcile()
    return { id, name: local, address: `${local}@example.test` }
}

const action = (ref: string, params: Record<string, string> = {}) => ({ uid: newId(), ref, params })
const move = (folder: string) => action('mail:move-to-folder', { folder })
const markRead = () => action('mail:mark-as-read')
const star = () => action('mail:star-message')

type Condition = { field: string; op: string; value?: string }

const conditionsOf = (conditions: Condition[]) => ({
    match: 'all',
    groups: conditions.length === 0 ? [] : [{ match: 'all', conditions }],
})

const about = (word: string): Condition => ({ field: 'subject', op: 'contains', value: word })

async function makeRule(
    client: SignedInClient,
    actions: ReturnType<typeof action>[],
    conditions: Condition[],
    values: Row = {}
) {
    const id = newId()
    await insert(client, 'core/rules', {
        id,
        name: 'rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: TRIGGER,
        conditions: conditionsOf(conditions),
        actions,
        ...values,
    })
    return id
}

const orgRule = (actions: ReturnType<typeof action>[], conditions: Condition[]) =>
    makeRule(owner, actions, conditions, { scope: 'org' })

/** A word that no other mail and no other rule of this file has. */
const newWord = () => `w${newId().slice(-10).toLowerCase()}`

const post = (path: string) =>
    action('core:post-webhook', {
        url: `http://127.0.0.1:${(web.address() as AddressInfo).port}${path}`,
    })

/** Makes `change` after the event of the mails with this word, and before the actions of its other rules. */
async function between(word: string, change: () => Promise<unknown>) {
    const path = `/${word}`
    onPost.set(path, change)
    await orgRule([post(path)], [about(word)])
    return () => expect(posted).toContain(path)
}

const deliverMail = (to: string, subject: string, values: Partial<Mail> = {}) =>
    deliver(mail.smtpPort, { from: SENDER, to, subject, text: 'A text.', ...values })

/** Delivers one mail, and waits for its rules. `reader` is a member of the mailbox. */
async function send(
    to: string,
    subject: string,
    reader: SignedInClient,
    values: Partial<Mail> = {}
) {
    await deliverMail(to, subject, values)
    await untilPasses(async () => {
        const arrivals = await rows(reader, 'mail/arrivals')
        expect(arrivals.map(row => row.subject)).toContain(subject)
    })
    await settleJobs(mail.server)
}

/** The state of the message with this subject, as this reader sees it. */
async function stateOf(reader: SignedInClient, subject: string) {
    const arrival = (await rows(reader, 'mail/arrivals')).find(row => row.subject === subject)
    const state = (await rows(reader, 'mailproto/states')).find(
        row => row.message === arrival?.message
    )
    const folder = (await rows(reader, 'mailproto/folders')).find(row => row.id === state?.folder)
    return {
        id: String(state?.id),
        folder: folder?.special,
        seen: state?.seen,
        flagged: state?.flagged,
    }
}

interface Result {
    ref: string
    status: string
    message?: string
}

async function runsOf(client: SignedInClient, rule: string) {
    const runs = await rows(client, 'core/rule_runs')
    return runs
        .filter(run => run.rule === rule)
        .map(run => ({
            matched: run.matched === true,
            error: run.error,
            results: ((run.results ?? []) as unknown as Result[]).map(({ ref, status, message }) =>
                message === undefined ? { ref, status } : { ref, status, message }
            ),
            summary: run.trigger_summary as Row,
        }))
}

const resultsOf = async (client: SignedInClient, rule: string) =>
    (await runsOf(client, rule)).flatMap(run => run.results)

/** The native audit of `mailproto`: the updates of one state. */
async function auditOf(reader: SignedInClient, state: string) {
    const answer = await reader.fetch('/api/ferrobase/v1/records/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify({
            collection: 'audit',
            where: { collection: { _eq: 'mailproto/states' }, record: { _eq: state } },
            limit: 100,
        }),
    })
    const body = await answer.json()
    expect(answer.status, JSON.stringify(body)).toBe(200)
    const records = body.records as Row[]
    return records.filter(row => row.op === 'update')
}

/** The entries of the audit log of core for a state. */
async function ruleEntries(state: string) {
    const entries = await rows(owner, 'core/audit_logs')
    return entries.filter(
        row => row.resource_type === 'mailproto/states' && row.resource_id === state
    )
}

/** A person of `newPerson` has no name. */
async function rename({ id }: SignedInClient, name: string) {
    const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
    })
    expect(answer.status).toBe(200)
}

const UNTOUCHED = { folder: 'inbox', seen: false, flagged: false }

describe('the conditions', () => {
    const FILE: Partial<Mail> = {
        headers: { From: `"Ann Lee" <${SENDER}>` },
        attachments: [{ name: 'a.txt', type: 'text/plain', content: 'A file.' }],
    }

    test('each field of the trigger can be a condition, and a run keeps these values', async () => {
        const person = await newPerson()
        const word = newWord()
        const conditions: Condition[] = [
            about(word),
            { field: 'from_address', op: 'equals', value: SENDER },
            { field: 'from_name', op: 'equals', value: 'Ann Lee' },
            { field: 'has_attachments', op: 'is_true' },
            { field: 'delivered_address', op: 'equals', value: person.address },
        ]
        const rules: string[] = []
        for (const condition of conditions) {
            rules.push(await makeRule(person, [star()], [about(word), condition]))
        }

        await send(person.address, `Yes ${word}`, person, FILE)
        // Each condition is false for this mail, except the first one and the address
        await send(person.address, `No ${newWord()}`, person, { from: 'bo@example.test' })

        for (const [index, rule] of rules.entries()) {
            const runs = await runsOf(person, rule)
            expect(runs.map(run => run.matched).sort(), conditions[index]?.field).toEqual([
                false,
                true,
            ])
        }
        const [first = ''] = rules
        const matched = (await runsOf(person, first)).find(run => run.matched)
        expect(matched?.summary).toEqual({
            subject: `Yes ${word}`,
            from_address: SENDER,
            from_name: 'Ann Lee',
            has_attachments: true,
            delivered_address: person.address,
        })
    })

    // This app has no package with an address book, so nothing knows the answer. It is not "no"
    test('an unknown "sender is in my contacts" matches neither way', async () => {
        const person = await newPerson()
        const word = newWord()
        const known = (op: string): Condition => ({ field: 'fields.sender_in_contacts', op })
        const yes = await makeRule(person, [star()], [about(word), known('is_true')])
        const no = await makeRule(person, [markRead()], [about(word), known('is_false')])

        await send(person.address, word, person)

        for (const rule of [yes, no]) {
            expect(await runsOf(person, rule)).toMatchObject([
                { matched: false, error: null, results: [] },
            ])
        }
        expect(await stateOf(person, word)).toMatchObject(UNTOUCHED)
    })

    test('the builder can test the conditions on recent mail', async () => {
        const person = await newPerson()
        const word = newWord()
        await send(person.address, word, person)

        const answer = await person.connection.call('mail.automationDryRun', {
            trigger: TRIGGER,
            scope: 'personal',
            conditions: conditionsOf([about(word)]),
        })

        expect(answer).toMatchObject({ total: 1, matches: [{ summary: { subject: word } }] })
    })
})

describe('the actions', () => {
    test.each([
        ['archive', () => move('archive'), { folder: 'archive' }],
        ['trash', () => move('trash'), { folder: 'trash' }],
        ['spam', () => move('spam'), { folder: 'junk' }],
        ['mark as read', markRead, { seen: true }],
        ['star', star, { flagged: true }],
    ])('%s changes the message of the arrival', async (_name, make, changed) => {
        const person = await newPerson()
        const word = newWord()
        const rule = await makeRule(person, [make()], [about(word)])

        await send(person.address, word, person)

        const state = await stateOf(person, word)
        expect(state).toMatchObject({ ...UNTOUCHED, ...changed })
        const [run, ...others] = await runsOf(person, rule)
        expect(others).toEqual([])
        expect(run?.results).toMatchObject([{ status: 'ok' }])
        expect(await auditOf(person, state.id)).toHaveLength(1)
        // Only its person reads a personal mailbox, and an admin must not see what happens in it
        expect(await ruleEntries(state.id)).toEqual([])
    })

    test('the rules of a person act in their order, each one after the one before it', async () => {
        const person = await newPerson()
        const word = newWord()
        // The rule that is made first has the later position
        const second = await makeRule(person, [move('inbox')], [about(word)], { position: 2 })
        let resultsAtPost: Result[] | undefined
        onPost.set(`/${word}`, async () => {
            resultsAtPost = await resultsOf(person, second)
        })
        await makeRule(person, [post(`/${word}`), move('archive')], [about(word)], { position: 1 })

        await send(person.address, word, person)

        expect(resultsAtPost).toEqual([])
        const state = await stateOf(person, word)
        // In the other order, the mail is in the archive, with one change
        expect(state.folder).toBe('inbox')
        expect(await auditOf(person, state.id)).toHaveLength(2)
    })

    test('a second action with the same change writes nothing and adds no audit entry', async () => {
        const person = await newPerson()
        const word = newWord()
        const rule = await makeRule(
            person,
            [move('archive'), move('archive'), star(), star()],
            [about(word)]
        )

        await send(person.address, word, person)

        expect((await resultsOf(person, rule)).map(result => result.status)).toEqual([
            'ok',
            'ok',
            'ok',
            'ok',
        ])
        const state = await stateOf(person, word)
        expect(await auditOf(person, state.id)).toHaveLength(2)
    })
})

describe('the owners', () => {
    test('a member through a group changes a shared mailbox, and it changes for all', async () => {
        const person = await newPerson()
        const other = await newPerson()
        const group = newId()
        await insert(owner, 'user_groups', { id: group, name: group })
        await insert(owner, 'group_members', { id: newId(), group_id: group, user: person.id })
        const team = await newShared(other)
        await addMember(team.id, { group_id: group })
        const word = newWord()
        const rule = await makeRule(person, [move('archive')], [about(word)])

        await send(team.address, word, other)

        expect(await runsOf(person, rule)).toMatchObject([{ results: [{ status: 'ok' }] }])
        const state = await stateOf(other, word)
        expect(state.folder).toBe('archive')
        // G241: the native row of `mailproto` has no person and no rule. The entry of this package names both
        expect(await auditOf(other, state.id)).toMatchObject([{ actor_kind: 'job', actor: null }])
        expect(await ruleEntries(state.id)).toMatchObject([
            {
                actor: person.id,
                via: 'rule',
                verb: 'updated',
                resource_label: `Move to folder: ${team.name}`,
                metadata: { rule },
            },
        ])
    })

    test('each change of one rule in a shared mailbox has its own entry, and no change has none', async () => {
        const person = await newPerson()
        const team = await newShared(person)
        const word = newWord()
        await makeRule(
            person,
            [move('archive'), move('inbox'), move('archive'), move('archive')],
            [about(word)]
        )

        await send(team.address, word, person)

        const state = await stateOf(person, word)
        expect(await ruleEntries(state.id)).toHaveLength(3)
    })

    test('a person who is no member of the mailbox has no run', async () => {
        const person = await newPerson()
        const stranger = await newPerson()
        const word = newWord()
        const rule = await makeRule(stranger, [star()], [about(word)])

        await send(person.address, word, person)

        expect(await runsOf(stranger, rule)).toEqual([])
    })

    test('a rule of the organization runs one time for each arrival', async () => {
        const team = await newShared(await newPerson(), await newPerson())
        const word = newWord()
        const rule = await orgRule([star()], [about(word)])

        await send(team.address, word, owner)

        expect(await runsOf(owner, rule)).toMatchObject([{ results: [{ status: 'ok' }] }])
        const state = await stateOf(owner, word)
        expect(state.flagged).toBe(true)
        expect(await auditOf(owner, state.id)).toHaveLength(1)
        expect(await ruleEntries(state.id)).toMatchObject([
            { actor: owner.id, via: 'rule', metadata: { rule } },
        ])
    })

    // The action has the rights of the author of the rule, and this author is no member of the mailbox
    test('a rule of the organization changes no mailbox that its author cannot see', async () => {
        const person = await newPerson()
        const word = newWord()
        const rule = await orgRule([move('trash')], [about(word)])

        await send(person.address, word, person)

        expect(await resultsOf(owner, rule)).toEqual([
            {
                ref: 'mail:move-to-folder',
                status: 'skipped',
                message: 'The message is not there, or the author of this rule may not see it now.',
            },
        ])
        expect(await stateOf(person, word)).toMatchObject(UNTOUCHED)
    })

    // The rules of the people run in the order of their ids, so the last one gives the end state, each time the same
    test('two members with two folders give the same end state each time', async () => {
        const people = [await newPerson(), await newPerson()].sort((a, b) => (a.id < b.id ? -1 : 1))
        const [first, last] = people as [Person, Person]
        const team = await newShared(first, last)
        const word = newWord()
        await makeRule(first, [move('archive')], [about(word)])
        await makeRule(last, [move('trash')], [about(word)])

        for (const subject of [`One ${word}`, `Two ${word}`]) {
            await send(team.address, subject, first)
            const state = await stateOf(first, subject)
            expect(state.folder).toBe('trash')
            expect(await auditOf(first, state.id)).toHaveLength(2)
            const entries = await ruleEntries(state.id)
            expect(entries.map(entry => entry.actor).sort()).toEqual([first.id, last.id])
        }
    })
})

describe('a right that is lost between the arrival and the run', () => {
    const NOT_SEEN = 'The message is not there, or the author of this rule may not see it now.'

    async function lose(change: (person: Person, team: { id: string }) => Promise<unknown>) {
        const person = await newPerson()
        const team = await newShared(person)
        const word = newWord()
        const asked = await between(word, () => change(person, team))
        const rule = await makeRule(person, [move('archive')], [about(word)])

        await send(team.address, word, owner)
        asked()

        expect(await stateOf(owner, word)).toMatchObject(UNTOUCHED)
        return { person, rule }
    }

    const memberRow = async (person: Person, mailbox: string) => {
        const members = await rows(owner, 'mailproto/members')
        const row = members.find(each => each.mailbox === mailbox && each.user === person.id)
        return String(row?.id)
    }

    const accessOf = (person: Person, access: string) =>
        insert(owner, 'core/org_pkg_access', {
            id: newId(),
            user: person.id,
            pkg: 'mail',
            access,
        })

    const account = async (person: Person, patch: object) => {
        const answer = await owner.fetch(`/api/auth/admin/users/${person.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
        })
        expect(answer.status, await answer.clone().text()).toBeLessThan(300)
    }

    test('the membership: the run says why, and nothing changes', async () => {
        const { person, rule } = await lose(async (gone, team) => {
            const id = await memberRow(gone, team.id)
            await owner.connection.write([{ op: 'delete', collection: 'mailproto/members', id }])
        })

        expect(await resultsOf(person, rule)).toMatchObject([
            { status: 'skipped', message: NOT_SEEN },
        ])
    })

    test('the role of a writer: a reader changes nothing', async () => {
        const { person, rule } = await lose(async (reader, team) => {
            const id = await memberRow(reader, team.id)
            await update(owner, 'mailproto/members', id, { role: 'reader' })
        })

        expect(await resultsOf(person, rule)).toMatchObject([
            {
                status: 'skipped',
                message: 'The author of this rule may only read this mailbox.',
            },
        ])
    })

    test('the level "read only" in Mail', async () => {
        const { person, rule } = await lose(other => accessOf(other, 'readonly'))

        expect(await resultsOf(person, rule)).toMatchObject([
            {
                status: 'skipped',
                message: 'The author of this rule has read-only access to Mail.',
            },
        ])
    })

    const NO_APP = 'The author of this rule has no access to the app of this rule now.'
    const NOT_ACTIVE = 'The author of this rule cannot use rules any more.'

    const shutOut = async (person: Person) => {
        const row = await accessOf(person, 'none')
        return () =>
            owner.connection.write([
                { op: 'delete', collection: 'core/org_pkg_access', id: row.id },
            ])
    }
    const changed = (patch: object, back: object) => async (person: Person) => {
        await account(person, patch)
        return () => account(person, back)
    }

    // Only the author of a rule of a person reads its runs, and this person reads them again with the right back
    test.each([
        ['the level "none" in Mail', shutOut, NO_APP],
        ['the role: a guest', changed({ role: 'guest' }, { role: 'member' }), NOT_ACTIVE],
        ['the account: disabled', changed({ disabled: true }, { disabled: false }), NOT_ACTIVE],
    ])('%s stops the run with a reason', async (_name, take, reason) => {
        let giveBack: () => Promise<unknown> = async () => {}
        const { person, rule } = await lose(async gone => {
            giveBack = await take(gone)
        })

        await giveBack()
        const again = await clients.signInAgain(person)

        expect(await runsOf(again, rule)).toMatchObject([{ error: reason, results: [] }])
    })

    test('the mailbox goes into delete', async () => {
        const person = await newPerson()
        const team = await newShared(person)
        const word = newWord()
        const asked = await between(word, () =>
            owner.connection.call('mail.deleteMailbox', { mailbox: team.id, name: team.name })
        )
        const rule = await makeRule(person, [move('archive')], [about(word)])

        await deliverMail(team.address, word)
        await untilPasses(() => asked())
        // The job of the delete runs again after a delay for each part
        await mail.server.jobs.drain({ withinMs: 60_000 })
        await settleJobs(mail.server)

        const [result] = await resultsOf(person, rule)
        expect(result).toMatchObject({ status: 'skipped', message: NOT_SEEN })
    })
})

describe('what changes between two steps', () => {
    const NOT_SEEN = 'The message is not there, or the author of this rule may not see it now.'

    // G206: no function deletes one message for good, only the delete of its mailbox takes it. So the test deletes the
    // row with full authority
    test('a message that is deleted before the run is skipped', async () => {
        const person = await newPerson()
        const word = newWord()
        let deleted = ''
        const asked = await between(word, async () => {
            const arrival = (await rows(person, 'mail/arrivals')).find(row => row.subject === word)
            deleted = String(arrival?.message)
            await mail.server.records.delete('mailproto/messages', deleted)
        })
        const rule = await makeRule(person, [move('archive')], [about(word)])

        // Not `send`: the arrival of a message can go before the test reads it
        await deliverMail(person.address, word)
        await untilPasses(() => asked())
        await settleJobs(mail.server)

        expect(await mail.server.records.get('mailproto/messages', deleted)).toBeNull()
        expect(await runsOf(person, rule)).toMatchObject([
            { error: null, results: [{ status: 'skipped', message: NOT_SEEN }] },
        ])
    })

    test('the mailbox is lost between the first action of a run and the next one', async () => {
        const person = await newPerson()
        const team = await newShared(person)
        const word = newWord()
        const path = `/${word}`
        onPost.set(path, async () => {
            const members = await rows(owner, 'mailproto/members')
            const row = members.find(each => each.mailbox === team.id && each.user === person.id)
            await owner.connection.write([
                { op: 'delete', collection: 'mailproto/members', id: String(row?.id) },
            ])
        })
        const rule = await makeRule(
            person,
            [move('archive'), post(path), markRead()],
            [about(word)]
        )

        await send(team.address, word, owner)

        expect(await resultsOf(person, rule)).toMatchObject([
            { status: 'ok' },
            { status: 'ok' },
            { status: 'skipped', message: NOT_SEEN },
        ])
        expect(await stateOf(owner, word)).toMatchObject({ folder: 'archive', seen: false })
    })

    test('after a removal, the rule of the new owner acts, and not the one of the removed person', async () => {
        const leaver = await newPerson()
        const heir = await newPerson()
        const word = newWord()
        const ofLeaver = await makeRule(leaver, [move('trash')], [about(word)])
        const ofHeir = await makeRule(heir, [star()], [about(word)])
        const profiles = await rows(leaver, 'mailproto/profiles')
        const mailbox = String(profiles.find(row => row.user === leaver.id)?.inbox)
        await rename(leaver, 'Lee Leaver')
        leaver.connection.close()
        const removal = await owner.fetch(
            `/api/auth/admin/users/${leaver.id}?transferTo=${heir.id}`,
            {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
            }
        )
        expect(removal.status).toBe(200)
        await reconcile()

        // The removal takes the addresses of the person, so new mail needs an address for the mailbox that stays
        const local = `after-${newId().slice(-8).toLowerCase()}`
        await insert(owner, 'mailproto/addresses', {
            id: newId(),
            local_part: local,
            domain,
            mailbox,
        })
        await reconcile()

        await send(`${local}@example.test`, word, heir)

        expect(await runsOf(heir, ofHeir)).toMatchObject([{ results: [{ status: 'ok' }] }])
        expect(await stateOf(heir, word)).toMatchObject({ folder: 'inbox', flagged: true })
        expect(runCount(ofHeir)).toBe(1)
        expect(runCount(ofLeaver)).toBe(0)
        // The hand-over gives the new owner a member row, and the mailbox keeps its `owner`: it is not the heir's own
        const state = await stateOf(heir, word)
        expect(await ruleEntries(state.id)).toMatchObject([
            { actor: heir.id, resource_label: 'Star the message: Lee Leaver' },
        ])
    })
})

// A manager can add a member to a personal mailbox. Then a rule of another person changes the mail of its owner
describe('a rule that changes the personal mailbox of another person', () => {
    async function inboxOf(person: Person) {
        const profiles = await rows(person, 'mailproto/profiles')
        return String(profiles.find(row => row.user === person.id)?.inbox)
    }

    type Author = () => Promise<{ author: SignedInClient; values: Row }>
    const added: Author = async () => ({ author: await newPerson(), values: {} })
    const organization: Author = async () => ({ author: owner, values: { scope: 'org' } })

    test.each([
        ['of an added member', added],
        ['of the organization', organization],
    ])('a rule %s gets an entry with the name of that person', async (_name, authorOf) => {
        const person = await newPerson()
        await rename(person, 'Pat Owner')
        const { author, values } = await authorOf()
        await addMember(await inboxOf(person), { user: author.id })
        const word = newWord()
        const rule = await makeRule(author, [star()], [about(word)], values)

        await send(person.address, word, person)

        const state = await stateOf(person, word)
        expect(state.flagged).toBe(true)
        expect(await ruleEntries(state.id)).toMatchObject([
            { actor: author.id, resource_label: 'Star the message: Pat Owner', metadata: { rule } },
        ])
    })
})

// No part of this server finds a virus, so no mail can have this verdict. The test writes the arrival row with full
// authority, which runs the hooks as the write of the job does. The second row shows that such a write starts the rules
test('an arrival with the verdict virus starts no rule', async () => {
    const person = await newPerson()
    const word = newWord()
    await send(person.address, word, person)
    const [found] = (await rows(person, 'mail/arrivals')).filter(row => row.subject === word)
    const stored = await mail.server.records.get('mail/arrivals', String(found?.id))
    const rule = await makeRule(person, [star()], [about(word)])
    const { id, _version, _created, _updated, ...arrival } = stored ?? { id: '' }
    const writeAs = async (verdict: string) => {
        await mail.server.records.delete('mail/arrivals', String(id))
        await mail.server.records.create('mail/arrivals', { ...arrival, id, verdict })
        await settleJobs(mail.server)
    }

    await writeAs('virus')
    expect(await runsOf(person, rule)).toEqual([])

    await writeAs('accept')
    expect(await runsOf(person, rule)).toMatchObject([{ results: [{ status: 'ok' }] }])
})

describe('no loop', () => {
    const AUTOMATIC = 'This mail is automatic, so no email is sent.'

    async function sendingRule() {
        const person = await newPerson()
        const word = newWord()
        const to = `${word}@example.test`
        const rule = await makeRule(
            person,
            [action('core:send-email', { to, subject: 'Got it', body: 'Thanks.' })],
            [about(word)]
        )
        return { person, word, to, rule }
    }

    test('a normal mail gives one email', async () => {
        const { person, word, to, rule } = await sendingRule()

        await send(person.address, word, person)

        expect(await resultsOf(person, rule)).toMatchObject([{ status: 'ok' }])
        expect(await mail.server.mail({ to })).toHaveLength(1)
    })

    test.each<[string, Partial<Mail>]>([
        ['with `Auto-Submitted`', { headers: { 'Auto-Submitted': 'auto-replied' } }],
        ['of a rule of this server', { headers: { 'X-TinyCld-Loop': 'app.example.test' } }],
        ['with an empty envelope sender', { envelopeFrom: '' }],
    ])('a mail %s gives no email, and the history says why', async (_name, values) => {
        const { person, word, to, rule } = await sendingRule()

        await send(person.address, word, person, values)

        expect(await resultsOf(person, rule)).toEqual([
            { ref: 'core:send-email', status: 'skipped', message: AUTOMATIC },
        ])
        expect(await mail.server.mail({ to })).toEqual([])
    })

    // The mail of the rule comes back to its own mailbox, with the headers that the server gave it
    test('a mail of a rule to its own mailbox gives no second mail', async () => {
        const person = await newPerson()
        const word = newWord()
        const to = person.address
        const rule = await makeRule(
            person,
            [action('core:send-email', { to, subject: word, body: 'Thanks.' })],
            [about(word)]
        )
        await send(to, word, person)
        const [sent, ...others] = await mail.server.mail({ to })
        expect(others).toEqual([])
        expect(sent?.headers).toHaveProperty('X-TinyCld-Loop')

        await deliverMail(to, sent?.subject ?? '', { headers: { ...sent?.headers } })
        await untilPasses(async () => expect(await runsOf(person, rule)).toHaveLength(2))
        await settleJobs(mail.server)

        const results = await resultsOf(person, rule)
        expect(results.map(result => result.status).sort()).toEqual(['ok', 'skipped'])
        expect(results.find(result => result.status === 'skipped')?.message).toBe(AUTOMATIC)
        expect(await mail.server.mail({ to })).toHaveLength(1)
    })

    test('a junk mail starts no rule', async () => {
        const person = await newPerson()
        const word = newWord()
        const rule = await makeRule(person, [move('inbox'), markRead()], [about(word)])

        await send(person.address, word, person, {
            text: 'http://192.0.2.1/x',
            headers: { From: `"boss@other.test" <${SENDER}>`, Date: null, 'Message-ID': null },
        })

        expect(await stateOf(person, word)).toMatchObject({ folder: 'junk', seen: false })
        expect(await runsOf(person, rule)).toEqual([])
    })
})
