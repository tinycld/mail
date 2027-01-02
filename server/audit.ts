// The audit log of what a person changes in the setup of mail: `mailproto` has its own log of the state of a message
// only. A write of the server, as a delivery, has no user and gives no entry.
//
// G217: `mailproto` has a native audit of domains, mailboxes, members and addresses, but no screen of core shows it: the
// screen "Audit log" reads only `core/audit_logs`. So this package makes the entries for all but mailboxes. No hook of
// this package can be on `mailproto/mailboxes`: each delivery writes the counters of the mailbox, so a hook of it runs in
// the transaction of the delivery, and a failure of it would refuse the mail. `README.md` has the rule.
//
// The hooks of one commit share 100 ms, so another client than the app cannot delete a mailbox with many member rows
// (measured: 500 rows pass with 63 ms CPU on a development machine, 250 failed on a slow one), and the mailbox stays. The
// app deletes with `server/delete-mailbox.ts`, where these rows have no entry. This limit goes with the hook.
import { hooks } from 'ferrobase:server'
import {
    type AuditDb,
    type AuditHookDb,
    type AuditHooks,
    auditCollection,
    auditEvent,
    findNamed,
    viaOf,
} from '@tinycld/core/server/audit'
import { addressLabels, MOST_IN_LIST, personNames } from './audit-names'
import { mailboxesInDelete } from './delete-mark'

auditCollection({ hooks }, 'mailproto/domains', { label: 'name', typeName: 'Mail domain' })

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

// The delete of a mailbox has one entry, of `logMailboxDeleted`. The member rows that it takes and the addresses that it
// renames have none: their hooks run at the commit, when the mark is set
const unlessDeleting: AuditHooks = {
    beforeCommit(address, run) {
        hooks.beforeCommit(address as 'mailproto/members', async context => {
            const gone = await mailboxesInDelete()
            const changes = context.changes.filter(
                ({ record, old }) => !gone.has(textOf((old ?? record)?.mailbox))
            )
            await run({ ...context, changes })
        })
    },
}

interface Mailbox {
    kind: string
    name: string | null
    owner: string | null
}

/** These mailboxes by their ids. One that is gone is not in it. */
async function findMailboxes(db: AuditHookDb, ids: readonly string[]) {
    const all = [...new Set(ids)]
    const found = new Map<string, Mailbox>()
    for (let at = 0; at < all.length; at += MOST_IN_LIST) {
        const part = await db.find('mailproto/mailboxes', {
            where: { id: { _in: all.slice(at, at + MOST_IN_LIST) } },
            fields: ['kind', 'name', 'owner'],
            limit: MOST_IN_LIST,
        })
        for (const { id, kind, name, owner } of part) found.set(id, { kind, name, owner })
    }
    return found
}

/**
 * The name of each of these mailboxes in the log. A personal mailbox has the name of its owner: a person can change the
 * name of the mailbox, and the log must still say whose mail it is.
 */
async function mailboxNames(db: AuditHookDb, ids: readonly string[]) {
    const mailboxes = await findMailboxes(db, ids)
    const owners = [...mailboxes.values()].map(({ owner }) => textOf(owner)).filter(Boolean)
    const people = await personNames(db, owners)
    return (id: string) => {
        const mailbox = mailboxes.get(id)
        return mailbox?.kind === 'personal' ? people.get(textOf(mailbox.owner)) : mailbox?.name
    }
}

// A row of two ids says nothing to a person. The label is who got the right, and on which mailbox
auditCollection({ hooks: unlessDeleting }, 'mailproto/members', {
    typeName: 'Member of a mailbox',
    async labelRecords(records, db) {
        const ids = (field: string) =>
            records.map(record => textOf(record[field])).filter(id => id !== '')
        // The delete of a mailbox takes its rows, and then the mailbox is not there to read
        const mailboxName = await mailboxNames(db, ids('mailbox'))
        const people = await personNames(db, ids('user'))
        const groups = await findNamed(db, 'user_groups', ids('group_id'))
        return records.map(({ user, group_id, mailbox }) => {
            const who = people.get(textOf(user)) ?? groups.get(textOf(group_id))
            if (!who) return null
            return [who, mailboxName(textOf(mailbox))].filter(Boolean).join(': ')
        })
    },
})

// G217 (interim): the entry of the delete of a mailbox, which `server/delete-mailbox.ts` writes in the transaction that
// hides the mailbox. No other delete of a mailbox has an entry. Goes when a screen shows the native audit.
export function logMailboxDeleted(
    db: AuditDb,
    mailbox: { id: string; name: string },
    call: { user: { id: string }; session: { kind: string } }
) {
    return auditEvent(db, {
        // The function writes it one time for each mark
        key: null,
        verb: 'deleted',
        resourceType: 'mailproto/mailboxes',
        resourceId: mailbox.id,
        label: mailbox.name,
        actor: call.user.id,
        via: viaOf(call.session),
    })
}

type Change = Parameters<Parameters<AuditHooks['beforeCommit']>[1]>[0]['changes'][number]

// A person removes an address, opens it again or gives it to another mailbox. "Updated" with the ids of two mailboxes
// says nothing of that, so these changes have their own entry and no generic one
const isRemoveOrGive = ({ record, old }: Change) =>
    record !== null &&
    old !== null &&
    (Boolean(record.closed) !== Boolean(old.closed) ||
        textOf(record.mailbox) !== textOf(old.mailbox) ||
        textOf(record.group_id) !== textOf(old.group_id))

auditCollection(
    {
        hooks: {
            beforeCommit: (address, run) =>
                unlessDeleting.beforeCommit(address, context =>
                    run({
                        ...context,
                        changes: context.changes.filter(change => !isRemoveOrGive(change)),
                    })
                ),
        },
    },
    'mailproto/addresses',
    {
        typeName: 'Mail address',
        async labelRecords(records, db) {
            const labelOf = await addressLabels(
                db,
                records.map(record => textOf(record.domain))
            )
            return records.map(record => labelOf(textOf(record.local_part), textOf(record.domain)))
        },
    }
)

/** `reopened` is only for an address that was closed. One that moves and stays closed is `updated`. */
function verbOf(record: Change['record'], old: Change['old']) {
    if (record?.closed) return old?.closed ? 'updated' : 'removed'
    return old?.closed ? 'reopened' : 'moved'
}

/** What the entry says of the mailbox, or of the group, that the address delivers to. */
async function targetNames(db: AuditHookDb, rows: readonly Change['old'][]) {
    const ids = (field: string) => rows.map(row => textOf(row?.[field])).filter(id => id !== '')
    const mailboxName = await mailboxNames(db, ids('mailbox'))
    const groups = await findNamed(db, 'user_groups', ids('group_id'))
    return (row: Change['old']) =>
        mailboxName(textOf(row?.mailbox)) ?? groups.get(textOf(row?.group_id)) ?? null
}

hooks.beforeCommit('mailproto/addresses', async ({ changes, user, db }) => {
    const done = changes.filter(isRemoveOrGive)
    if (user === null || done.length === 0) return
    const nameOf = await targetNames(
        db,
        done.flatMap(({ record, old }) => [record, old])
    )
    const labelOf = await addressLabels(
        db,
        done.map(({ record }) => textOf(record?.domain))
    )
    for (const { id, record, old } of done) {
        const verb = verbOf(record, old)
        await auditEvent(db, {
            key: null,
            verb,
            resourceType: 'mailproto/addresses',
            resourceId: id,
            label: labelOf(textOf(record?.local_part), textOf(record?.domain)),
            actor: user.id,
            via: viaOf(user.session),
            metadata:
                verb === 'removed'
                    ? // One write can close an address and move it: it was removed from the old one
                      { mailbox: nameOf(old) }
                    : { old_mailbox: nameOf(old), new_mailbox: nameOf(record) },
        })
    }
})
