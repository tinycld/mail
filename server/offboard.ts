// At the removal of a person, the one who takes over the data becomes an owner of the personal mailbox, and of each
// personal mailbox that the removed person got in this way. With no new owner they stay as they are. Nothing here
// deletes mail. `mailproto` does its own step after this one: the addresses, the identities and the shared mailboxes
// with no other owner.
//
// `owner`, and not `member`: the row of the removed person counts as no owner, and only an owner or a manager writes the
// members of a mailbox.
import { hooks, log, type OffboardContext, type Tx } from 'ferrobase:server'
import { auditEvent, viaOf } from '@tinycld/core/server/audit'
import { nameHeir } from './heirs'

const MEMBERS = 'mailproto/members'

type Heir = NonNullable<OffboardContext['to']>

async function personalMailboxesOf(db: Tx, user: string) {
    // A person has one. The limit only bounds the read
    const found = await db.find('mailproto/mailboxes', {
        where: { kind: { _eq: 'personal' }, owner: { _eq: user } },
        fields: ['kind'],
        limit: 100,
    })
    return found.map(({ id }) => id)
}

/** A personal mailbox to hand over, with the name of its person: the name of the mailbox in the log. */
interface Personal {
    id: string
    person: string
}

// The most values in one list of a filter
const PAGE = 100

/**
 * The personal mailboxes of removed people that the leaver has an own `owner` row of, such as one that the leaver got at
 * an earlier removal. They go on to the next owner. A `member` or a `reader` row passes no access on: the new owner
 * would get more rights than the leaver had.
 *
 * SECURITY: the owner of the mailbox must be a deleted user. An admin or a helper can have a row in the personal mailbox
 * of a LIVE person, and that access is not theirs to pass on: never take out this condition.
 */
async function inheritedMailboxesOf(db: Tx, leaver: string): Promise<Personal[]> {
    const inherited: Personal[] = []
    let last = ''
    while (true) {
        const rows = await db.find(MEMBERS, {
            where: { user: { _eq: leaver }, role: { _eq: 'owner' }, id: { _gt: last } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: ['mailbox'],
            limit: PAGE,
        })
        const boxes = await db.find('mailproto/mailboxes', {
            where: {
                id: { _in: rows.map(row => row.mailbox) },
                kind: { _eq: 'personal' },
                owner: { _neq: leaver },
            },
            fields: ['owner'],
            limit: PAGE,
        })
        const gone = await db.find('users', {
            where: { id: { _in: boxes.map(box => box.owner ?? '') }, deleted: { _eq: true } },
            fields: ['name'],
            limit: PAGE,
        })
        const names = new Map(gone.map(({ id, name }) => [id, name]))
        for (const { id, owner } of boxes) {
            const person = names.get(owner ?? '')
            if (person !== undefined) inherited.push({ id, person })
        }
        const end = rows.at(-1)
        if (!end || rows.length < PAGE) return inherited
        last = end.id
    }
}

/**
 * Makes `to` an owner of `mailbox`. Gives null when `to` is one already. The database takes a second row of one person,
 * so this reads first.
 */
async function makeOwner(db: Tx, mailbox: string, to: Heir) {
    const own = await db.find(MEMBERS, {
        where: { mailbox: { _eq: mailbox }, user: { _eq: to.id } },
        fields: ['role'],
        limit: 100,
    })
    if (own.some(({ role }) => role === 'owner')) return null
    const [present] = own
    if (!present) {
        const { id } = await db.create(MEMBERS, { mailbox, user: to.id, role: 'owner' })
        return { id, verb: 'created' }
    }
    await db.update(MEMBERS, present.id, { role: 'owner' })
    return {
        id: present.id,
        verb: 'updated',
        metadata: { role: { before: present.role, after: 'owner' } },
    }
}

// G217: a delete of a user runs no `beforeCommit` hook, so the audit hook of `audit.ts` does not see the row. This is the
// one entry of the hand-over. The native audit of `mailproto` takes its place.
async function logHandOver(
    { db, to, actor }: OffboardContext,
    written: NonNullable<Awaited<ReturnType<typeof makeOwner>>>,
    person: string
) {
    await auditEvent(db, {
        // The delete and this entry are one transaction, which does not run again
        key: null,
        verb: written.verb,
        resourceType: MEMBERS,
        resourceId: written.id,
        // The form of `audit.ts`: who got the right, and the mailbox, which has the name of its person
        label: [to?.name, person].filter(Boolean).join(': '),
        actor: actor?.id ?? null,
        via: viaOf(actor?.session ?? null),
        metadata: written.metadata,
    })
}

hooks.offboard(async context => {
    const { user, to, db, self, dryRun } = context
    // A person who deletes the own account names no new owner: the server gives `to` as null then. `self` says it also
    // if that changes
    if (self || to === null) return
    const own = await personalMailboxesOf(db, user.id)
    const mailboxes: Personal[] = [
        ...own.map(id => ({ id, person: user.name })),
        ...(await inheritedMailboxesOf(db, user.id)),
    ]
    // A guest reads no mailbox, also with a member row
    if (to.role === 'guest') {
        // A dry run changes nothing, and the dialog of the removal makes one each time
        for (const { id: mailbox } of dryRun ? [] : mailboxes) {
            log.warn('mail.offboard', 'a guest does not get the personal mailbox', { mailbox })
        }
        return
    }
    let handedOver = 0
    for (const { id, person } of mailboxes) {
        const written = await makeOwner(db, id, to)
        // Also for one who was an owner already: this removal names that person (`storage.ts`)
        await nameHeir(db, id, to.id, user.id)
        if (written === null) continue
        await logHandOver(context, written, person)
        handedOver += 1
    }
    // The dialog of the removal shows this count with its name as words
    return handedOver > 0 ? { personalMailboxesHandedOver: handedOver } : undefined
})
