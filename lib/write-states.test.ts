// What the runner gets when the socket of a write is lost: the connection of the app, the real client and a real server,
// through `writeStates`. The socket of the test never sends the write, so the client cannot know if the server has it
import { newId, type Row } from '@ferrobase/client'
import { openDb } from '@tinycld/core/client/lib/data'
import type { Session } from '@tinycld/core/client/lib/session'
import {
    insert,
    rows,
    startCoreServer,
    type TestServer,
    testClients,
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import mailproto from '../shared/mailproto'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'
import { changeStates, Stopped } from './change-states'
import { writeStates } from './write-states'

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let user: { id: string; token: string }
let stateOfMail: () => Promise<Row | undefined>

beforeAll(async () => {
    mail = await startMailServer(settings => startCoreServer('test', settings))
    clients = testClients(mail.server)
    const owner = await clients.signIn('owner')
    user = await mail.server.signIn({ role: 'owner' })
    const domains = await rows(owner, 'mailproto/domains')
    const domain = String(domains.find(row => row.name === 'example.test')?.id)
    const mailbox = newId()
    const local = mailbox.toLowerCase()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: local })
    // The owner of the client reads the rows, and the user of the test writes them
    for (const id of [owner.id, user.id]) {
        await insert(owner, 'mailproto/members', { id: newId(), mailbox, user: id, role: 'owner' })
    }
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: local,
        domain,
        mailbox,
    })
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: `${local}@example.test`,
        subject: 'A subject',
        text: 'A text.',
    })
    stateOfMail = async () =>
        (await rows(owner, 'mailproto/states')).find(row => row.mailbox === mailbox)
})

afterAll(async () => {
    vi.unstubAllGlobals()
    clients?.close()
    await mail?.stop()
})

/** The thread of the mail. A wait works only inside a test. */
async function threadOfMail() {
    let thread = ''
    await untilPasses(async () => {
        const state = await stateOfMail()
        expect(state).toBeDefined()
        thread = String(state?.thread)
    })
    return thread
}

/**
 * Runs the action of one row over a connection that keeps the write, and does `lose` when it has it. `isRefused`: the
 * server takes no socket after the lost one.
 */
async function actionWithLostWrite(
    lose: (socket: WebSocket, close: () => void) => void,
    isRefused = false
) {
    const thread = await threadOfMail()
    let isLost = false
    let close = () => {}
    class Keeps extends WebSocket {
        override send(data: Parameters<WebSocket['send']>[0]) {
            if (typeof data !== 'string' || !data.includes('"t":"write"')) {
                return super.send(data)
            }
            isLost = true
            queueMicrotask(() => lose(this, close))
        }
    }
    vi.stubGlobal('WebSocket', Keeps)
    const auth = () => (isLost && isRefused ? 'no-token' : user.token)
    const db = openDb({ url: mail.server.url, auth: auth as unknown as Session['auth'] }, user.id)
    close = () => db.close()
    const states = db.context.collection({ package: 'mailproto', collection: mailproto.states })
    const writer = {
        states,
        connection: db.connection,
        runs: { mustWait: () => false, start: () => {}, end: () => {} },
        progress: () => {},
        write: writeStates,
    }
    try {
        return await changeStates(writer, {
            threads: [thread],
            plan: found =>
                found.map(row => ({
                    id: row.id,
                    thread,
                    set: { flagged: true },
                    before: { flagged: false },
                })),
        }).then(
            () => undefined,
            (error: unknown) => error
        )
    } finally {
        db.close()
        vi.unstubAllGlobals()
    }
}

const codeOf = (error: unknown) => {
    expect(error).toBeInstanceOf(Stopped)
    const stopped = error as Stopped
    expect(stopped.maybe).toHaveLength(1)
    return (stopped.cause as { code?: string }).code
}

test('a `Db` that closes under a write gives `unknown_outcome`, and the row may have changed', async () => {
    const error = await actionWithLostWrite((_, close) => close())
    expect(codeOf(error)).toBe('unknown_outcome')
})

test('a server that refuses the next socket gives `unknown_outcome`', async () => {
    const error = await actionWithLostWrite(socket => socket.close(), true)
    expect(codeOf(error)).toBe('unknown_outcome')
})
