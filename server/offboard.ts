// At the removal of a person, the one who takes over the data becomes an owner of the personal mailbox, and of each
// personal mailbox that the removed person got in this way. With no new owner they stay as they are. Nothing here
// deletes mail. `mailproto` does its own step after this one: the addresses, the identities and the shared mailboxes
// with no other owner.
//
// `owner`, and not `member`: the row of the removed person counts as no owner, and only an owner or a manager writes the
// members of a mailbox.
import { hooks, type OffboardContext, type Tx } from 'ferrobase:server'
import { auditEvent, viaOf } from '@tinycld/core/server/audit'
import { addressLabels, personName, personNames } from './audit-names'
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
            fields: ['name', 'username', 'email'],
            limit: PAGE,
        })
        const names = new Map(gone.map(person => [person.id, personName(person)]))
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
// one entry of the hand-over. It goes when a screen shows the native audit of `mailproto`.
async function logHandOver(
    { db, actor }: OffboardContext,
    written: NonNullable<Awaited<ReturnType<typeof makeOwner>>>,
    heir: string | undefined,
    person: string
) {
    await auditEvent(db, {
        // The delete and this entry are one transaction, which does not run again
        key: null,
        verb: written.verb,
        resourceType: MEMBERS,
        resourceId: written.id,
        // The form of `audit.ts`: who got the right, and the mailbox, which has the name of its person
        label: [heir, person].filter(Boolean).join(': '),
        actor: actor?.id ?? null,
        via: viaOf(actor?.session ?? null),
        metadata: written.metadata,
    })
}

/**
 * The entries of the addresses of the personal mailbox, which `mailproto` changes after this handler and with no
 * `beforeCommit` hook (G217). With no new owner (`heir` null) it closes each open one. With a new owner it moves each one,
 * open or closed, to the personal mailbox of that person, which it makes first when there is none. The form is that of
 * `audit.ts`: `moved` for an open address, and `updated` for a closed one, which stays closed.
 */
async function logAddresses({ user, db, actor }: OffboardContext, heir: string | null) {
    const own = await personalMailboxesOf(db, user.id)
    const old = personName(user)
    const entryOf = (closed: boolean) => {
        if (heir === null) return { verb: 'removed', metadata: { mailbox: old } }
        const verb = closed ? 'updated' : 'moved'
        return { verb, metadata: { old_mailbox: old, new_mailbox: heir } }
    }
    let last = ''
    while (true) {
        const rows = await db.find('mailproto/addresses', {
            where: {
                mailbox: { _in: own },
                id: { _gt: last },
                ...(heir === null && { closed: { _eq: false } }),
            },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: ['local_part', 'domain', 'closed'],
            limit: PAGE,
        })
        const labelOf = await addressLabels(
            db,
            rows.map(row => row.domain)
        )
        for (const { id, local_part, domain, closed } of rows) {
            await auditEvent(db, {
                // The delete and this entry are one transaction, which does not run again
                key: null,
                resourceType: 'mailproto/addresses',
                resourceId: id,
                label: labelOf(local_part, domain),
                actor: actor?.id ?? null,
                via: viaOf(actor?.session ?? null),
                ...entryOf(Boolean(closed)),
            })
        }
        const end = rows.at(-1)
        if (!end || rows.length < PAGE) return
        last = end.id
    }
}

hooks.offboard(async context => {
    const { user, to, db, self } = context
    // A person who deletes the own account names no new owner: the server gives `to` as null then. `self` says it also
    // if that changes
    if (self || to === null) {
        await logAddresses(context, null)
        return
    }
    // `to` is no guest: the hook of core refuses one, and a test of this package proves it
    const own = await personalMailboxesOf(db, user.id)
    const heir = (await personNames(db, [to.id])).get(to.id)
    await logAddresses(context, heir ?? to.name)
    const mailboxes: Personal[] = [
        ...own.map(id => ({ id, person: personName(user) })),
        ...(await inheritedMailboxesOf(db, user.id)),
    ]
    let handedOver = 0
    for (const { id, person } of mailboxes) {
        const written = await makeOwner(db, id, to)
        // Also for one who was an owner already: this removal names that person (`storage.ts`)
        await nameHeir(db, id, to.id, user.id)
        if (written === null) continue
        await logHandOver(context, written, heir, person)
        handedOver += 1
    }
    // The dialog of the removal shows this count with its name as words
    return handedOver > 0 ? { personalMailboxesHandedOver: handedOver } : undefined
})
