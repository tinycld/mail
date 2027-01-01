// A person with a mailbox, mail for it, and the moves of that mail that no screen has yet
import { randomUUID } from 'node:crypto'
import {
    expect,
    type NewMember,
    ownerOf,
    signInOnDevice,
    type TestServer,
} from '@tinycld/core/e2e-helpers'
import { findRow } from './mail-rows'
import { deliver } from './smtp'

const DOMAIN = 'example.test'

export type Person = NewMember & { address: string }

/** Makes the profile and the personal mailbox of a new account now, not within the hour (G203). */
export async function withMailbox(server: TestServer, member: NewMember): Promise<Person> {
    const owner = await ownerOf(server)
    // raw write: no screen runs the reconciler, which else runs once an hour
    const response = await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })
    expect(response.status).toBe(200)
    const profile = await findRow(server, 'mailproto/profiles', 'user', member.id)
    return { ...member, address: `${profile.email_name}@${DOMAIN}` }
}

/** One mail by SMTP, from a person outside. */
export async function mail(server: TestServer, to: string, subject: string) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    await deliver(port, { from: `writer@${DOMAIN}`, to, subject, text: 'Hello.' })
}

interface Stored {
    /** The `Message-ID` of the message, without the domain. */
    id?: string
    replyTo?: string
    draft?: boolean
    text?: string
}

/**
 * Stores one message in the personal mailbox of a person with the test route of `mailproto`: for a number of messages
 * that SMTP is too slow for, and for a draft, which no screen writes yet.
 */
export async function store(
    server: TestServer,
    person: Person,
    subject: string,
    { id = randomUUID(), replyTo, draft = false, text = 'Hello.' }: Stored = {}
) {
    const headers = [
        `From: <writer@${DOMAIN}>`,
        `To: <${person.address}>`,
        `Subject: ${subject}`,
        `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
        `Message-ID: <${id}@${DOMAIN}>`,
        ...(replyTo ? [`In-Reply-To: <${replyTo}@${DOMAIN}>`] : []),
        'Content-Type: text/plain; charset=utf-8',
    ]
    const query = draft ? '?direction=draft' : ''
    // raw write: a setup of many messages or of a draft. No screen writes a message yet
    const response = await fetch(`${server.url}/api/mailproto/_test/deliver/${person.id}${query}`, {
        method: 'POST',
        body: `${headers.join('\r\n')}\r\n\r\n${text}\r\n`,
    })
    const answer = await response.text()
    expect(response.status, answer).toBe(200)
}

type Auth = Awaited<ReturnType<typeof signInOnDevice>>

async function ask(auth: Auth, path: 'query' | 'write', body: unknown) {
    // raw write: the state of a message, as the person. The screens have no action on a message yet
    const response = await auth.fetch(`/api/ferrobase/v1/records/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify(body),
    })
    const answer = await response.text()
    expect(response.status, answer).toBe(200)
    return JSON.parse(answer) as { records?: ({ id: string; [field: string]: unknown } | null)[] }
}

async function firstRow(auth: Auth, collection: string, where: Record<string, string>) {
    const filter = Object.fromEntries(
        Object.entries(where).map(([field, value]) => [field, { _eq: value }])
    )
    const { records = [] } = await ask(auth, 'query', { collection, where: filter, limit: 1 })
    const [found] = records
    if (!found) throw new Error(`no row of ${collection}`)
    return found
}

export interface Change {
    folder?: 'inbox' | 'sent' | 'archive' | 'junk' | 'trash'
    seen?: boolean
    flagged?: boolean
}

/** Changes the state of the one message with this subject, as a person who reads and writes the mailbox. */
export async function change(
    server: TestServer,
    person: NewMember,
    subject: string,
    { folder, ...flags }: Change
) {
    const auth = await signInOnDevice(server, person)
    const thread = await firstRow(auth, 'mailproto/threads', { subject })
    const state = await firstRow(auth, 'mailproto/states', { thread: thread.id })
    const moved = folder
        ? await firstRow(auth, 'mailproto/folders', {
              mailbox: String(state.mailbox),
              special: folder,
          })
        : undefined
    const set = moved ? { ...flags, folder: moved.id } : flags
    await ask(auth, 'write', {
        ops: [{ op: 'update', collection: 'mailproto/states', id: state.id, set }],
    })
}
