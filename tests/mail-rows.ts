// Rows that a spec makes as a setup, with no screen: writes of a signed-in user to the data API of the server
import { randomUUID } from 'node:crypto'
import { expect, newUserId, ownerOf } from '@tinycld/core/e2e-helpers'

type Server = Parameters<typeof ownerOf>[0]

async function ask(server: Server, path: 'query' | 'write', body: unknown) {
    const auth = await ownerOf(server)
    // raw write: setup that the specs do not test: hundreds of member rows, and rows of a mailbox whose admin is no member,
    // which no screen shows
    const response = await auth.fetch(`/api/ferrobase/v1/records/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify(body),
    })
    const answer = await response.text()
    expect(response.status, answer).toBe(200)
    return JSON.parse(answer) as { records?: ({ id: string; [field: string]: unknown } | null)[] }
}

/** Inserts rows as the seeded owner, who is a manager. Gives their ids. */
export async function insertRows(server: Server, collection: string, rows: object[]) {
    const ids = rows.map(() => newUserId())
    const ops = rows.map((row, index) => ({
        op: 'insert',
        collection,
        row: { id: ids[index], ...row },
    }))
    // In parts: one write has a time limit for the hooks of all its rows
    for (let from = 0; from < ops.length; from += 100) {
        await ask(server, 'write', { ops: ops.slice(from, from + 100) })
    }
    return ids
}

/** Changes one row as the seeded owner: what another manager does at the same time. */
export async function updateRow(server: Server, collection: string, id: string, set: object) {
    await ask(server, 'write', { ops: [{ op: 'update', collection, id, set }] })
}

/** The first row with this value, as the seeded owner reads it. */
export async function findRow(server: Server, collection: string, field: string, value: string) {
    const where = { [field]: { _eq: value } }
    const { records = [] } = await ask(server, 'query', { collection, where, limit: 1 })
    const [found] = records
    if (!found) throw new Error(`no row of ${collection} with this ${field}`)
    return found
}

/** A shared mailbox with the members `members`, made by the seeded owner. */
export async function makeSharedMailbox(
    server: Server,
    name: string,
    members: ({ user: string } | { group_id: string })[],
    role: 'owner' | 'member' | 'reader' = 'owner'
) {
    const [mailbox = ''] = await insertRows(server, 'mailproto/mailboxes', [
        { kind: 'shared', name },
    ])
    await insertRows(
        server,
        'mailproto/members',
        members.map(member => ({ mailbox, role, ...member }))
    )
    return mailbox
}
