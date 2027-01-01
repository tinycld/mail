// Who gets the mail that a removed person left. The offboard names that person in `mail/heirs`, and the count of the
// storage reads it (`storage.ts`).
import type { Tx } from 'ferrobase:server'
import type { BytesDb } from '@tinycld/core/server/quota/storage-source'

const HEIRS = 'mail/heirs'

// The most values in one list of a filter, and so the size of each part of a read
export const PAGE = 100

export function* chunksOf(values: readonly string[]) {
    for (let start = 0; start < values.length; start += PAGE) {
        yield values.slice(start, start + PAGE)
    }
}

/** Those of `ids` who can read mail that another person left: not deleted, and not a guest, who reads no mailbox. */
export async function heirsAmong(db: BytesDb, ids: readonly string[]) {
    const found = new Set<string>()
    for (const part of chunksOf([...new Set(ids)])) {
        const users = await db.find('users', {
            where: { id: { _in: part }, deleted: { _eq: false }, role: { _neq: 'guest' } },
            fields: ['role'],
            limit: PAGE,
        })
        for (const { id } of users) found.add(id)
    }
    return found
}

/** The named person of each of these mailboxes that has one, at most `PAGE`. */
export async function namedHeirsOf(db: BytesDb, mailboxes: readonly string[]) {
    const rows = await db.find(HEIRS, {
        where: { mailbox: { _in: mailboxes } },
        fields: ['mailbox', 'user'],
        limit: PAGE,
    })
    return new Map(rows.map(row => [row.mailbox, row.user]))
}

/** True when `user` is still a person whom `storage.ts` can count the mailbox for. */
async function stillHolds(db: Tx, mailbox: string, user: string) {
    const rows = await db.find('mailproto/members', {
        where: { mailbox: { _eq: mailbox }, user: { _eq: user }, role: { _eq: 'owner' } },
        fields: [],
        limit: 1,
    })
    return rows.length > 0 && (await heirsAmong(db, [user])).has(user)
}

/**
 * Names `to` as the heir of `mailbox`, at the removal of `leaver`. A named person who is not the leaver and who still
 * holds the mailbox stays: the leaver was only another owner of it, such as an admin who took access.
 */
export async function nameHeir(db: Tx, mailbox: string, to: string, leaver: string) {
    const [present] = await db.find(HEIRS, {
        where: { mailbox: { _eq: mailbox } },
        fields: ['user'],
        limit: 1,
    })
    if (!present) {
        await db.create(HEIRS, { mailbox, user: to })
        return
    }
    if (present.user !== leaver && (await stillHolds(db, mailbox, present.user))) return
    await db.update(HEIRS, present.id, { user: to })
}
