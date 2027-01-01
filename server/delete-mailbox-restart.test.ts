// The delete of a mailbox goes on after a stop of the server. A test server keeps no data over a stop, so this one is
// `ferrobase serve` on a data directory of the test.
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { connect, newId } from '@ferrobase/client'
import { untilPasses } from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
    filesAndSearchRows,
    fillMailbox,
    nothingOfMailbox,
    rowsOfMailbox,
} from '../tests/mail-fill'

const PUBLIC_URL = 'http://127.0.0.1'
const app = join(import.meta.dirname, '../../..')
const binary = process.env.FERROBASE_BIN ?? join(app, '../ferrobase/ferrobase')
const SETTINGS = [
    'pkg.mailproto.hostname=mail.example.test',
    'pkg.mailproto.outbound=relay',
    'pkg.mailproto.relay.host=127.0.0.1',
    'pkg.mailproto.relay.port=1',
    // Nothing listens there: no check of a name reaches another machine
    'pkg.mailproto.dns.servers=127.0.0.1:9',
]

let data: string
let prebuilt: string
const stops: (() => Promise<unknown>)[] = []

// A build of its own: a `serve` with no build writes the type files of the workspace
beforeAll(() => {
    data = mkdtempSync(join(tmpdir(), 'tinycld-mail-delete-'))
    prebuilt = `${data}-build`
    const args = ['build', '--app', app, '--out', prebuilt, '--no-minify']
    const { status, stderr } = spawnSync(binary, args, { encoding: 'utf8' })
    if (status !== 0) throw new Error(`the build of the app failed\n${stderr.slice(-3000)}`)
}, 120_000)

afterAll(async () => {
    for (const stop of stops) await stop()
    rmSync(data, { recursive: true, force: true })
    rmSync(prebuilt, { recursive: true, force: true })
})

const env = {
    ...process.env,
    FERROBASE_HTTP_PUBLIC_URL: PUBLIC_URL,
    FERROBASE_LISTENERS_BIND: 'mailproto.smtp=127.0.0.1:0/plain',
}

async function serve() {
    const args = ['serve', '--app', app, '--data', data, '--prebuilt', prebuilt, '--port', '0']
    const set = SETTINGS.flatMap(setting => ['--set', setting])
    const child = spawn(binary, [...args, '--public-url', PUBLIC_URL, ...set], { env })
    const closed = once(child, 'close')
    const lines: string[] = []
    createInterface({ input: child.stderr }).on('line', line => lines.push(line))
    const url = await new Promise<string>((resolve, reject) => {
        child.once('close', code => {
            reject(new Error(`serve ended with ${code}\n${lines.slice(-30).join('\n')}`))
        })
        createInterface({ input: child.stdout }).on('line', line => {
            const event = JSON.parse(line)
            if (event.event === 'ready') resolve(event.url)
        })
    })
    const stop = async () => {
        if (child.exitCode === null) child.kill('SIGTERM')
        await closed
    }
    stops.push(stop)
    return { url, stop }
}

/** A `ferrobase auth` command on the data directory. */
function auth(command: string[]) {
    // With no `--app` the command does not know the roles of the app
    const args = ['auth', ...command, '--app', app, '--data', data]
    const { status, stdout, stderr } = spawnSync(binary, args, {
        encoding: 'utf8',
        input: 'correct horse battery staple',
        env,
    })
    if (status !== 0) throw new Error(`${command.join(' ')}\n${stdout}\n${stderr}`)
    return stdout.trim()
}

function withDatabase<T>(run: (database: DatabaseSync) => T): T {
    const database = new DatabaseSync(join(data, 'db/data.sqlite'))
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return run(database)
    } finally {
        database.close()
    }
}

const rowsOf = (mailbox: string) => withDatabase(database => rowsOfMailbox(database, mailbox))

const jobsOf = (mailbox: string) =>
    withDatabase(database =>
        database
            .prepare(
                `SELECT state FROM _jobs WHERE package = 'mail' AND name = 'mail-mailbox-delete'
                AND payload LIKE '%' || ? || '%' AND state IN ('waiting', 'running')`
            )
            .all(mailbox)
    )

// The messages of each mailbox. A job is one part: it takes 100 and asks for its next run 250 ms later
// (`server/delete-mailbox.ts`). So the jobs of the mailboxes take turns, and no delete of so many ends in less than
// 25 s, also on a fast machine
const MESSAGES = 10_000

/** Leaves `count` messages of the mailbox, and the threads that have one. */
function keep(database: DatabaseSync, mailbox: string, count: number) {
    database
        .prepare(
            `DELETE FROM mailproto_messages WHERE mailbox = ? AND id NOT IN
            (SELECT id FROM mailproto_messages WHERE mailbox = ? LIMIT ?)`
        )
        .run(mailbox, mailbox, count)
    database
        .prepare(
            `DELETE FROM mailproto_threads WHERE mailbox = ? AND id NOT IN
            (SELECT thread FROM mailproto_messages WHERE mailbox = ?)`
        )
        .run(mailbox, mailbox)
}

/**
 * A delete of message rows leaves the summary of a thread with no message. `mailproto` can remove it at the next start,
 * so the rows of a mailbox are compared without it.
 */
function dropStaleSummaries(database: DatabaseSync, mailbox: string) {
    database
        .prepare(
            `DELETE FROM mailproto_thread_states WHERE mailbox = ? AND thread NOT IN
            (SELECT thread FROM mailproto_states WHERE mailbox = ?)`
        )
        .run(mailbox, mailbox)
}

test('a delete goes on after a stop, and a delete with no mark does nothing', async () => {
    // The first start makes the tables
    await (await serve()).stop()
    const admin = newId()
    const person = ['--id', admin, '--email', 'admin@example.test', '--role', 'admin']
    auth(['create-user', ...person, '--password-stdin'])
    const [box, cancelled, emptied] = [newId(), newId(), newId()]
    withDatabase(database => {
        const mailbox = database.prepare(
            "INSERT INTO mailproto_mailboxes (id, kind, name, _version, _seq) VALUES (?, 'shared', ?, 1, 0)"
        )
        mailbox.run(box, 'Big')
        mailbox.run(cancelled, 'Cancelled')
        mailbox.run(emptied, 'Emptied')
        // Only a member reads a mailbox, and so deletes it
        const member = database.prepare(
            "INSERT INTO mailproto_members (id, mailbox, user, role, _version, _seq) VALUES (?, ?, ?, 'owner', 1, 0)"
        )
        member.run(newId(), box, admin)
        member.run(newId(), cancelled, admin)
        fillMailbox(database, box, MESSAGES)
        fillMailbox(database, cancelled, MESSAGES)
        member.run(newId(), emptied, admin)
        fillMailbox(database, emptied, MESSAGES)
    })

    const first = await serve()
    const signedIn = await fetch(`${first.url}/api/auth/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            name: 'admin@example.test',
            password: 'correct horse battery staple',
        }),
    })
    const { token, accessToken = token } = await signedIn.json()
    const connection = connect({
        url: `${first.url.replace('http', 'ws')}/ws`,
        auth: () => accessToken,
    })
    await untilPasses(() => expect(connection.status()).toBe('open'))
    await connection.call('mail.deleteMailbox', { mailbox: box, name: 'Big' })
    await connection.call('mail.deleteMailbox', { mailbox: cancelled, name: 'Cancelled' })
    await connection.call('mail.deleteMailbox', { mailbox: emptied, name: 'Emptied' })
    // The first part of `box` is done
    await untilPasses(() => expect(rowsOf(box).mailproto_messages).toBeLessThan(MESSAGES))
    connection.close()
    await first.stop()

    // No delete can have ended, in whatever order their jobs ran and however fast: each one takes `MESSAGES` rows
    for (const mailbox of [box, cancelled, emptied]) {
        const left = rowsOf(mailbox)
        expect(left.mailproto_mailboxes).toBe(1)
        expect(left.mailproto_messages).toBeGreaterThan(0)
    }
    // A stop in the middle of the parts
    expect(rowsOf(box).mailproto_messages).toBeLessThan(MESSAGES)
    // A stop just before the last step: nothing is left but the mailbox and its mark. A stop between the last part and the
    // last step cannot be timed, so the test makes the state. The rows of `box` that stay are few, so its end is soon
    withDatabase(database => {
        keep(database, emptied, 0)
        keep(database, box, 200)
        dropStaleSummaries(database, cancelled)
        database
            .prepare("DELETE FROM _kv WHERE package = 'mail' AND key = ?")
            .run(`delete:${cancelled}`)
    })
    expect(rowsOf(emptied)).toMatchObject({
        mailproto_mailboxes: 1,
        mailproto_messages: 0,
        mailproto_threads: 0,
    })
    expect(rowsOf(box)).toMatchObject({ mailproto_mailboxes: 1, mailproto_messages: 200 })
    const cancelledRows = rowsOf(cancelled)

    await serve()
    await untilPasses(() => {
        expect(rowsOf(box)).toEqual(nothingOfMailbox)
        expect(rowsOf(emptied)).toEqual(nothingOfMailbox)
        expect(jobsOf(cancelled)).toEqual([])
    })
    expect(rowsOf(cancelled)).toEqual(cancelledRows)
    // Each message that stays has its search row, and no search hit of a deleted mailbox stays
    const { searchRows } = withDatabase(filesAndSearchRows)
    expect(searchRows).toBe(cancelledRows.mailproto_messages)
}, 120_000)
