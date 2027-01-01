// At the removal of a person, the one who takes over the data becomes an owner of the personal mailbox. With no new
// owner it stays as it is. Nothing here deletes mail. `mailproto` does its own step after this one: the addresses, the
// identities and the shared mailboxes with no other owner.
//
// `owner`, and not `member`: the row of the removed person counts as no owner, and only an owner or a manager writes the
// members of a mailbox.
import { hooks, log, type OffboardContext, type Tx } from 'ferrobase:server'
import { auditEvent, viaOf } from '@tinycld/core/server/audit'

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
    { db, user, to, actor }: OffboardContext,
    written: NonNullable<Awaited<ReturnType<typeof makeOwner>>>
) {
    await auditEvent(db, {
        // The delete and this entry are one transaction, which does not run again
        key: null,
        verb: written.verb,
        resourceType: MEMBERS,
        resourceId: written.id,
        // The form of `audit.ts`: who got the right, and the mailbox, which has the name of its person
        label: [to?.name, user.name].filter(Boolean).join(': '),
        actor: actor?.id ?? null,
        via: viaOf(actor?.session ?? null),
        metadata: written.metadata,
    })
}

hooks.offboard(async context => {
    const { user, to, db } = context
    if (to === null) return
    const mailboxes = await personalMailboxesOf(db, user.id)
    // A guest reads no mailbox, also with a member row
    if (to.role === 'guest') {
        for (const mailbox of mailboxes) {
            log.warn('mail.offboard', 'a guest does not get the personal mailbox', { mailbox })
        }
        return
    }
    let handedOver = 0
    for (const mailbox of mailboxes) {
        const written = await makeOwner(db, mailbox, to)
        if (written === null) continue
        await logHandOver(context, written)
        handedOver += 1
    }
    // The dialog of the removal shows this count with its name as words
    return handedOver > 0 ? { personalMailboxesHandedOver: handedOver } : undefined
})
