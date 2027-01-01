// The level `none` for a read of server code with the rights of the caller (`ctx.db`), which a route gives over HTTP. Mail
// has no such route, so a package of the test reads `mail/arrivals`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    makeFeatureApp,
    rows,
    type ScratchApp,
    testClients,
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

const PROBE = {
    'manifest.ts': `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'probe',
    version: '1.0.0',
    description: 'Reads the arrivals of mail',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2', mail: '>=1.0.0 <2' },
})
`,
    'server/index.ts': `
import { routes } from 'ferrobase:server'
routes.get('/arrivals', async (_request, { db }) =>
    Response.json((await db.find('mail/arrivals', { fields: ['subject'], limit: 100 })).map(row => row.subject))
)
`,
}

let directory: string
let app: ScratchApp
let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tinycld-mail-probe-'))
    const probe = join(directory, 'probe')
    for (const [file, text] of Object.entries(PROBE)) {
        mkdirSync(join(probe, file, '..'), { recursive: true })
        writeFileSync(join(probe, file), text)
    }
    app = makeFeatureApp(join(import.meta.dirname, '..'), probe)
    mail = await startMailServer(settings =>
        startServer({ app: app.dir, binary: app.binary, env: 'test', settings })
    )
    clients = testClients(mail.server)
}, 120_000)

afterAll(async () => {
    clients?.close()
    await mail?.stop()
    app?.remove()
    rmSync(directory, { recursive: true, force: true })
})

test('with the level none, a read of server code over HTTP gives no arrival', async () => {
    const owner = await clients.signIn('owner')
    const person = await clients.signIn('member')
    const domain = (await rows(owner, 'mailproto/domains')).find(row => row.name === 'example.test')
    const mailbox = newId()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'read' })
    await insert(owner, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: person.id,
        role: 'member',
    })
    await insert(owner, 'mailproto/addresses', {
        id: newId(),
        local_part: 'read',
        domain: String(domain?.id),
        mailbox,
    })
    await deliver(mail.smtpPort, {
        from: 'sender@example.test',
        to: 'read@example.test',
        subject: 'A subject',
        text: 'A text.',
    })
    const read = async () => (await person.fetch('/api/probe/arrivals')).json()
    await untilPasses(async () => expect(await read()).toEqual(['A subject']))

    await insert(owner, 'core/org_pkg_access', {
        id: newId(),
        user: person.id,
        pkg: 'mail',
        access: 'none',
    })

    expect(await read()).toEqual([])
})
