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

export type Person = NewMember & { address: string; mailbox: string }

/** Makes the profile and the personal mailbox of a new account now, not within the hour (G203). */
export async function withMailbox(server: TestServer, member: NewMember): Promise<Person> {
    const owner = await ownerOf(server)
    // raw write: no screen runs the reconciler, which else runs once an hour
    const response = await owner.fetch('/api/mailproto/reconcile', { method: 'POST' })
    expect(response.status).toBe(200)
    const profile = await findRow(server, 'mailproto/profiles', 'user', member.id)
    const mailbox = String(profile.inbox)
    return { ...member, address: `${profile.email_name}@${DOMAIN}`, mailbox }
}

/** One mail by SMTP, from a person outside. */
export async function mail(server: TestServer, to: string, subject: string) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    await deliver(port, { from: `writer@${DOMAIN}`, to, subject, text: 'Hello.' })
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
    if (!found) throw new Error(`no row of ${collection} ${JSON.stringify(where)}`)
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
    // `mailproto` keeps the subject of a thread in lower case
    const thread = await firstRow(auth, 'mailproto/threads', { subject: subject.toLowerCase() })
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

/** True when the one message of the thread with this subject is read. */
export async function isRead(server: TestServer, person: NewMember, subject: string) {
    const auth = await signInOnDevice(server, person)
    const thread = await firstRow(auth, 'mailproto/threads', { subject: subject.toLowerCase() })
    const state = await firstRow(auth, 'mailproto/states', { thread: thread.id })
    return state.seen === true
}
