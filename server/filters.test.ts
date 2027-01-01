// A mail comes in by SMTP, and the filter of this package marks automatic mail in the reasons of its message. The filter
// changes no verdict and no folder.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { type Connection, connect } from '@ferrobase/client'
import { rows, startCoreServer, type TestServer } from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver, type Mail } from '../tests/smtp'

// Every test mail has these marks, so that a search of the log finds any subject or sender
const SUBJECT = 'SECRETSUBJECT'
const SENDER = 'secret.sender@example.test'

const directory = mkdtempSync(join(tmpdir(), 'tinycld-mail-filters-'))
const log = join(directory, 'server.log')

let mail: MailServer<TestServer>
let connection: Connection
/** The seeded user, a member of the shared mailbox `support`. */
let member: { id: string; connection: Connection }

// The harness gives no log of a server, so the server is a script that writes it to a file
async function startWithLogFile(settings: Record<string, string>) {
    const before = process.env.FERROBASE_BIN
    const real = before ?? resolve(import.meta.dirname, '../../../../ferrobase/ferrobase')
    const program = join(directory, 'ferrobase')
    writeFileSync(program, `#!/bin/sh\nexec "${real}" "$@" 2>>"${log}"\n`)
    chmodSync(program, 0o755)
    process.env.FERROBASE_BIN = program
    try {
        return await startCoreServer('test', settings)
    } catch (error) {
        // The reason of a failed start is in the log only
        throw new Error(`${String(error)}\n${readFileSync(log, 'utf8').slice(-4000)}`)
    } finally {
        if (before === undefined) delete process.env.FERROBASE_BIN
        else process.env.FERROBASE_BIN = before
    }
}

beforeAll(async () => {
    mail = await startMailServer(startWithLogFile)
    const user = await mail.server.signInAs('user@tinycld.org')
    const url = `${mail.server.url.replace(/^http/, 'ws')}/ws`
    connection = connect({ url, auth: () => user.token })
    member = { id: user.id, connection }
})

afterAll(async () => {
    connection?.close()
    await mail?.stop()
    rmSync(directory, { recursive: true, force: true })
})

let sent = 0

/** Delivers a mail to `support@`, and gives the verdict, the reasons and the special folder of its message. */
async function stored(changes: Partial<Mail> = {}) {
    sent += 1
    const subject = `${SUBJECT} ${sent}`
    await deliver(mail.smtpPort, {
        from: SENDER,
        to: 'support@example.test',
        subject,
        text: 'A text.',
        ...changes,
    })
    const message = (await rows(member, 'mailproto/messages')).find(row => row.subject === subject)
    const state = (await rows(member, 'mailproto/states')).find(row => row.message === message?.id)
    const folders = await rows(member, 'mailproto/folders')
    const folder = folders.find(row => row.id === state?.folder)
    return { verdict: message?.verdict, reasons: message?.reasons, folder: folder?.special }
}

const marked = { verdict: 'accept', reasons: 'app_automatic', folder: 'inbox' }

test('a mail of a person has no mark', async () => {
    expect(await stored()).toEqual({ verdict: 'accept', reasons: '', folder: 'inbox' })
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
    [
        'a loop header after 64 KiB of fields',
        { headers: { ...padding, 'X-TinyCld-Loop': 'tinycld.example.test' } },
    ],
])('%s is marked, and stays in the inbox', async (_name, changes) => {
    expect(await stored(changes)).toEqual(marked)
})

test('an automatic mail with no Message-ID is marked', async () => {
    const headers = { 'Message-ID': null, 'Auto-Submitted': 'auto-generated' }
    expect(await stored({ headers })).toEqual({
        ...marked,
        reasons: 'no_message_id app_automatic',
    })
})

// A known limit: the filter gets no field after the one that does not fit, and cannot know that
test('a loop header after one field of 70 KiB is not seen', async () => {
    const big = Array.from({ length: 80 }, () => 'a'.repeat(900)).join('\r\n ')
    const headers = { 'X-Big': big, 'Auto-Submitted': 'auto-replied' }
    expect(await stored({ headers })).toMatchObject({ reasons: '' })
})

test('a junk mail stays junk, with and without the mark', async () => {
    const junk = { From: `"boss@other.test" <${SENDER}>`, Date: null, 'Message-ID': null }
    const text = 'http://192.0.2.1/x'
    expect(await stored({ text, headers: junk })).toMatchObject({
        verdict: 'junk',
        folder: 'junk',
        reasons: expect.not.stringContaining('app_automatic'),
    })
    expect(await stored({ text, headers: { ...junk, Precedence: 'bulk' } })).toMatchObject({
        verdict: 'junk',
        folder: 'junk',
        reasons: expect.stringContaining('app_automatic'),
    })
})

// Last: it reads the whole log
test('the log of the server has no subject and no sender of a mail', () => {
    const text = readFileSync(log, 'utf8')
    // The log is there
    expect(text).toContain('INFO')
    expect(text).not.toContain(SUBJECT)
    expect(text).not.toContain('secret.sender')
})
