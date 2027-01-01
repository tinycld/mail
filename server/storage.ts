// The bytes of the mail count for the storage limit of core. `mailproto` holds them: `used_bytes` of a mailbox is the sum
// of the sizes of its raw messages, drafts and sent mail too. The total of the organization is that of all mailboxes.
// A collection of a peer gets no hook: no delivery is refused, and only the hourly recount counts it ("Storage limit" in
// `CONVERSION.md` of the app).
//
// For one person, the owner field of a mailbox is not enough: a removed person stays the owner of the personal mailbox,
// also after the hand-over (`offboard.ts`). So a personal mailbox counts for:
// - its owner, while that person is not deleted (a disabled person or a guest too);
// - after that, the user of the first direct `owner` row, by id, who is not deleted and not a guest. With none, nobody.
// A shared mailbox, a `member` or a `reader` row, and a row of a group count for nobody.
import { cron, hooks, jobs, log, reject } from 'ferrobase:server'
import { type BytesDb, registerStorageSources } from '@tinycld/core/server/quota/storage-source'

// The most values in one list of a filter, and so the size of each part
const PAGE = 100

function* chunksOf(values: readonly string[]) {
    for (let start = 0; start < values.length; start += PAGE) {
        yield values.slice(start, start + PAGE)
    }
}

/** All rows of a read, in pages by id. `read` gives the next `PAGE` rows after an id. */
async function* pagesOf<Row extends { id: string }>(read: (after: string) => Promise<Row[]>) {
    let after = ''
    while (true) {
        const rows = await read(after)
        yield rows
        const end = rows.at(-1)
        if (!end || rows.length < PAGE) return
        after = end.id
    }
}

/** Those of `ids` that are deleted, or those that are not. */
async function usersOf(db: BytesDb, ids: readonly string[], { deleted }: { deleted: boolean }) {
    const found = new Set<string>()
    for (const part of chunksOf([...new Set(ids)])) {
        const users = await db.find('users', {
            where: { id: { _in: part }, deleted: { _eq: deleted } },
            fields: ['deleted'],
            limit: PAGE,
        })
        for (const { id } of users) found.add(id)
    }
    return found
}

/** Those of `ids` who can read mail that another person left: not deleted, and not a guest, who reads no mailbox. */
async function heirsAmong(db: BytesDb, ids: readonly string[]) {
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

/** For each mailbox, the user of its first direct `owner` row, by id, who can be its heir. */
async function heirsOf(db: BytesDb, mailboxes: readonly string[]) {
    const heirs = new Map<string, string>()
    const pages = pagesOf(after =>
        db.find('mailproto/members', {
            where: { mailbox: { _in: mailboxes }, role: { _eq: 'owner' }, id: { _gt: after } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: ['mailbox', 'user'],
            limit: PAGE,
        })
    )
    for await (const rows of pages) {
        const users = rows.flatMap(row => row.user ?? [])
        const able = await heirsAmong(db, users)
        for (const { mailbox, user } of rows) {
            if (user && able.has(user) && !heirs.has(mailbox)) heirs.set(mailbox, user)
        }
    }
    return heirs
}

/** The mailboxes, shared ones too, that a person of `users` has a direct `owner` row of. Each comes one time. */
async function ownedMailboxesOf(db: BytesDb, users: readonly string[]) {
    const mailboxes = new Set<string>()
    const pages = pagesOf(after =>
        db.find('mailproto/members', {
            where: { user: { _in: users }, role: { _eq: 'owner' }, id: { _gt: after } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: ['mailbox'],
            limit: PAGE,
        })
    )
    for await (const rows of pages) for (const { mailbox } of rows) mailboxes.add(mailbox)
    return [...mailboxes]
}

/**
 * The bytes of the personal mailboxes of each of `ids`, at most 99 users. The number of reads grows with the number of
 * pages, not with the number of users or mailboxes.
 */
async function bytesByUser(db: BytesDb, ids: readonly string[]) {
    const bytes = new Map<string, number>()
    const add = (user: string, size: number) => bytes.set(user, (bytes.get(user) ?? 0) + size)
    const live = [...(await usersOf(db, ids, { deleted: false }))]
    if (live.length === 0) return bytes
    const asked = new Set(live)

    // The own mailbox of a live person, also one with no member row. A person has one
    const own = await db.find('mailproto/mailboxes', {
        where: { kind: { _eq: 'personal' }, owner: { _in: live } },
        fields: ['owner', 'used_bytes'],
        limit: PAGE,
    })
    for (const { owner, used_bytes } of own) if (owner) add(owner, used_bytes)

    for (const part of chunksOf(await ownedMailboxesOf(db, live))) {
        const boxes = await db.find('mailproto/mailboxes', {
            where: { id: { _in: part }, kind: { _eq: 'personal' } },
            fields: ['owner', 'used_bytes'],
            limit: PAGE,
        })
        const owners = boxes.flatMap(box => box.owner ?? [])
        const gone = await usersOf(db, owners, { deleted: true })
        // The mailbox of a live person counts only for that person, also with an `owner` row of another one
        const inherited = boxes.filter(box => box.owner && gone.has(box.owner))
        if (inherited.length === 0) continue
        const heirs = await heirsOf(
            db,
            inherited.map(box => box.id)
        )
        // The first owner can be a user of another part of the recount, who gets the bytes there
        for (const { id, used_bytes } of inherited) {
            const heir = heirs.get(id)
            if (heir && asked.has(heir)) add(heir, used_bytes)
        }
    }
    return bytes
}

registerStorageSources({ cron, hooks, jobs, log, reject }, [
    {
        package: 'mail',
        collection: 'mailproto/mailboxes',
        sizeField: 'used_bytes',
        bytesByUser,
    },
])
