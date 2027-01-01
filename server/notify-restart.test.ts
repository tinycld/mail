// A stop of the server inside the window: the job that ends it stays, with its time. A test server keeps no data over a
// stop, so this one is `ferrobase serve` on a data directory of the test. Its clock is the real one, so the test waits the
// 2 minutes of the window.
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { untilPasses } from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startNoDns } from '../tests/dns'
import { deliver } from '../tests/smtp'

const PUBLIC_URL = 'http://127.0.0.1'
const PASSWORD = 'correct horse battery staple'
const app = join(import.meta.dirname, '../../..')
const binary = process.env.FERROBASE_BIN ?? join(app, '../ferrobase/ferrobase')
const SETTINGS = [
    'pkg.mailproto.hostname=mail.example.test',
    'pkg.mailproto.outbound=relay',
    'pkg.mailproto.relay.host=127.0.0.1',
    'pkg.mailproto.relay.port=1',
]

let data: string
let prebuilt: string
const stops: (() => Promise<unknown>)[] = []

// A build of its own: a `serve` with no build writes the type files of the workspace
beforeAll(async () => {
    // No check of a name reaches another machine
    const dns = await startNoDns()
    SETTINGS.push(`pkg.mailproto.dns.servers=${dns.address}`)
    stops.push(dns.stop)
    data = mkdtempSync(join(tmpdir(), 'tinycld-mail-notify-'))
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
    const ready = await new Promise<{ url: string; listeners: Record<string, number> }>(
        (resolve, reject) => {
            child.once('close', code => {
                reject(new Error(`serve ended with ${code}\n${lines.slice(-30).join('\n')}`))
            })
            createInterface({ input: child.stdout }).on('line', line => {
                const event = JSON.parse(line)
                if (event.event === 'ready') resolve(event)
            })
        }
    )
    const stop = async () => {
        if (child.exitCode === null) child.kill('SIGTERM')
        await closed
    }
    stops.push(stop)
    return { ...ready, stop }
}

function createOwner() {
    const person = ['--id', newId(), '--email', 'owner@example.test', '--role', 'owner']
    const args = [
        'auth',
        'create-user',
        ...person,
        '--password-stdin',
        '--app',
        app,
        '--data',
        data,
    ]
    const { status, stderr } = spawnSync(binary, args, {
        encoding: 'utf8',
        input: PASSWORD,
        env,
    })
    if (status !== 0) throw new Error(stderr)
}

function read(sql: string) {
    const database = new DatabaseSync(join(data, 'db/data.sqlite'), { readOnly: true })
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        return database.prepare(sql).all()
    } finally {
        database.close()
    }
}

const windows = () =>
    read(
        `SELECT * FROM _jobs WHERE package = 'mail' AND name = 'mail-notify-window'
        AND state = 'waiting'`
    )

test('the window of a notification stays over a stop of the server', async () => {
    // The first start makes the tables
    await (await serve()).stop()
    createOwner()
    const first = await serve()
    const signedIn = await fetch(`${first.url}/api/auth/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'owner@example.test', password: PASSWORD }),
    })
    const { token, accessToken = token } = await signedIn.json()
    const domain = await fetch(`${first.url}/api/ferrobase/v1/records/write`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
            'idempotency-key': newId(),
        },
        body: JSON.stringify({
            ops: [
                {
                    op: 'insert',
                    collection: 'mailproto/domains',
                    row: { id: newId(), name: 'example.test' },
                },
            ],
        }),
    })
    expect(domain.status, await domain.text()).toBe(200)
    // The reconciler makes the mailbox of the owner, and the address
    const reconciled = await fetch(`${first.url}/api/mailproto/reconcile`, {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
    })
    expect(reconciled.status).toBe(200)
    await deliver(first.listeners['mailproto.smtp'], {
        from: 'sender@example.test',
        to: 'owner@example.test',
        subject: 'before the stop',
        text: 'A text.',
    })
    await untilPasses(() => expect(windows()).toHaveLength(1))
    const [before] = windows()
    await first.stop()

    const second = await serve()
    expect(windows()).toEqual([before])
    expect(read('SELECT id FROM mail_notices WHERE sent = 0')).toHaveLength(1)
    const notices = () =>
        read(`SELECT title FROM core_notifications WHERE type = 'mail_new_message'`)
    await untilPasses(() => expect(notices()).toHaveLength(1))
    await second.stop()

    // One time: a further start has no job of it left, and makes no second one
    const third = await serve()
    await untilPasses(() => expect(windows()).toEqual([]))
    expect(notices()).toEqual([{ title: 'New mail from sender@example.test' }])
    await third.stop()
    // The window of 2 minutes passes in real time: no clock of `serve` moves
}, 180_000)
