// The entry of the audit log of core for a change of a rule in a shared mailbox. The native audit of `mailproto` has a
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
    mailbox(id: string): Promise<{ kind: string; name: string | null } | null>
}

/**
 * A second call for one change writes nothing. A personal mailbox gets no entry: nobody else reads its mail, and the
 * managers, who read the log, must not see what happens in it.
 */
export async function logRuleChange(
    { db, mailbox }: Deps,
    { rule, owner, action, changed }: RuleChange
) {
    const found = await mailbox(changed.mailbox)
    if (found?.kind !== 'shared') return
    // `auditEvent` takes no `rule` as the way, which only `auditCollection` of core writes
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
        label: [action, found.name].filter(Boolean).join(': '),
        actor: owner,
        via: null,
        metadata: { rule },
    })
}
