// The entry of the audit log of core for a change of a rule, but not in the own mailbox of its author. The native audit of `mailproto` has a
// row for the change too, but no place for the person or the rule.
//
// G241: this file goes when the native row can name the rule.
//
// Core makes such entries with `auditCollection`, which is a `beforeCommit` hook. A delivery writes `mailproto/states`, so
// this package has no hook on it, and writes the entry after the write of the action.
import { type AuditDb, auditEvent } from '@tinycld/core/server/audit'

/** A state that an action changed. It is a part of the stored answer of the write, so it is JSON. */
export interface Changed {
    state: string
    mailbox: string
    /** The `_version` of the state after the change. */
    version: number
}

export interface RuleChange {
    rule: string
    owner: string
    /** The label of the action. */
    action: string
    changed: Changed
}

interface Deps {
    db: AuditDb
    mailbox(id: string): Promise<Mailbox>
}

type Mailbox = { kind: string; name: string | null; owner: string | null } | null

/** A personal mailbox has the name of its owner, as in `audit.ts`: a person can change the name of the mailbox. */
async function nameOf(db: AuditDb, found: Mailbox) {
    if (found?.kind !== 'personal') return found?.name
    if (found.owner === null) return null
    return (await db.get('users', found.owner, { fields: ['name'] }))?.name
}

/**
 * A second call for one change writes nothing. The author of a rule gets no entry for a change in the own personal
 * mailbox. Each other change gets one: also a personal mailbox can have more members, and then a rule of another person
 * changes the mail of its owner.
 */
export async function logRuleChange(
    { db, mailbox }: Deps,
    { rule, owner, action, changed }: RuleChange
) {
    const found = await mailbox(changed.mailbox)
    if (found?.kind === 'personal' && found.owner === owner) return
    // The correct place for the way `rule` is the type of `via` of `auditEvent` in core, which refuses it. Only
    // `auditCollection` of core writes it, so this sets it on the row
    const asRule: AuditDb = {
        get: (collection, id, options) => db.get(collection, id, options),
        batch: operations =>
            db.batch(
                operations.map(({ create, record }) => ({
                    create,
                    record: { ...record, via: 'rule' },
                }))
            ),
    }
    await auditEvent(asRule, {
        // The rule and the version name one write, and the server makes both
        key: `${rule}:${changed.version}`,
        verb: 'updated',
        resourceType: 'mailproto/states',
        resourceId: changed.state,
        label: [action, await nameOf(db, found)].filter(Boolean).join(': '),
        actor: owner,
        via: null,
        metadata: { rule },
    })
}
