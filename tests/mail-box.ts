// A person with a mailbox, mail for it, and the moves of that mail that no screen has yet
import { randomUUID } from 'node:crypto'
import { expect, type NewMember, signInOnDevice, type TestServer } from '@tinycld/core/e2e-helpers'
import { findRow } from './mail-rows'
import { deliver, deliverAll, type Mail } from './smtp'

const DOMAIN = 'example.test'

export type Person = NewMember & { address: string; mailbox: string }

/** The profile of a new account, which the server makes by itself a moment after the account. */
export async function profileOf(server: TestServer, user: string) {
    let profile: Awaited<ReturnType<typeof findRow>> | undefined
    await expect(async () => {
        profile = await findRow(server, 'mailproto/profiles', 'user', user)
    }).toPass()
    return profile as Awaited<ReturnType<typeof findRow>>
}

export async function withMailbox(server: TestServer, member: NewMember): Promise<Person> {
    const profile = await profileOf(server, member.id)
    const mailbox = String(profile.inbox)
    return { ...member, address: `${profile.email_name}@${DOMAIN}`, mailbox }
}

/** A mail from a person outside. */
export const fromOutside = (to: string, subject: string): Mail => ({
    from: `writer@${DOMAIN}`,
    to,
    subject,
    text: 'Hello.',
})

export function smtpPort(server: TestServer) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    return port
}

/** One mail by SMTP, from a person outside. */
export const mail = (server: TestServer, to: string, subject: string) =>
    deliver(smtpPort(server), fromOutside(to, subject))

// For mails whose order is of no interest: one connection waits for each answer, so a few are faster
const CONNECTIONS = 4

/**
 * Many mails on a few connections. The server takes 600 connections in 5 minutes from one address, and the specs of a
 * worker use one server, so a connection for each mail is over that.
 */
export async function deliverOnFew(port: number, mails: Mail[]) {
    const parts = Array.from({ length: CONNECTIONS }, (_, from) =>
        mails.filter((_, index) => index % CONNECTIONS === from)
    )
    await Promise.all(parts.map(part => deliverAll(port, part)))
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
