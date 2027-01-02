// What an action of a rule writes: the state of the message of an arrival. The state is shared by the members of the
// mailbox. It writes nothing when the state is as the rule wants it, so there is no second audit entry.
import type { ActionTx } from '@tinycld/core/server/automation/registry'
import type { Changed, RuleChange } from './automation-audit'

export type Folder = 'inbox' | 'archive' | 'junk' | 'trash'

export type StateChange = { folder: Folder } | { seen: true } | { flagged: true }

/** `gone`: the message is not there, or `tx` may not see it. `same`: the state was so already. */
export type Outcome = { result: 'gone' } | { result: 'same' } | ({ result: 'changed' } & Changed)

const GONE = { result: 'gone' } as const
const SAME = { result: 'same' } as const

/** `tx` has the rules of the author of the rule. */
export async function changeState(
    tx: Pick<ActionTx, 'find' | 'update'>,
    message: string,
    change: StateChange
): Promise<Outcome> {
    const [state] = await tx.find('mailproto/states', {
        where: { message: { _eq: message } },
        fields: ['mailbox', 'folder', 'seen', 'flagged'],
        limit: 1,
    })
    if (state === undefined) return GONE
    let set: { folder: string } | { seen: true } | { flagged: true }
    if ('folder' in change) {
        const [folder] = await tx.find('mailproto/folders', {
            where: { mailbox: { _eq: state.mailbox }, special: { _eq: change.folder } },
            fields: [],
            limit: 1,
        })
        if (folder === undefined) return GONE
        if (folder.id === state.folder) return SAME
        set = { folder: folder.id }
    } else {
        if ('seen' in change ? state.seen : state.flagged) return SAME
        set = change
    }
    // The version of this write, and not of a read after it: another member can change the state at any time
    const written = await tx.update('mailproto/states', state.id, set)
    return { result: 'changed', state: state.id, mailbox: state.mailbox, version: written._version }
}

const NOT_SEEN = 'The message is not there, or the author of this rule may not see it now.'
const NOT_LOGGED = 'The mail was changed, but the audit log did not get the entry.'

// The refusals that are no failure of the rule: else each mail would fail, and core would turn the rule off
const REFUSALS: Readonly<Record<string, string>> = {
    rule_denied: 'The author of this rule may only read this mailbox.',
    package_read_only: 'The author of this rule has read-only access to Mail.',
}

/** A rule of the database gives its code. A guard refuses with `rejected`, and its code is the reason. */
function refusalOf(error: unknown) {
    if (!(error instanceof Error && 'code' in error)) return undefined
    const reason = 'reason' in error ? error.reason : undefined
    return REFUSALS[String(error.code === 'rejected' ? reason : error.code)]
}

/** The part of an `ActionContext` that a change of a state uses. */
export interface StepContext {
    readonly rule: { id: string }
    readonly owner: { id: string }
    write<T>(run: (tx: Pick<ActionTx, 'find' | 'update'>) => Promise<T>): Promise<T>
    skip(reason: string): never
}

async function writeState({ write, skip }: StepContext, message: string, change: StateChange) {
    try {
        return await write(tx => changeState(tx, message, change))
    } catch (error) {
        const refusal = refusalOf(error)
        if (refusal !== undefined) skip(refusal)
        throw error
    }
}

/**
 * One action of a step. When the step runs again after a stop of the server, `write` gives the answer of the first run, so
 * `audit` gets the same change again and the entry is not lost. An `audit` that fails gets no new try: the change stays,
 * and the history of the rule says it.
 */
export async function applyChange(
    context: StepContext,
    message: string,
    action: string,
    change: StateChange,
    audit: (entry: RuleChange) => Promise<void>
) {
    const outcome = await writeState(context, message, change)
    const { rule, owner, skip } = context
    if (outcome.result === 'gone') skip(NOT_SEEN)
    if (outcome.result !== 'changed') return
    const { state, mailbox, version } = outcome
    try {
        const changed = { state, mailbox, version }
        await audit({ rule: rule.id, owner: owner.id, action, changed })
    } catch (cause) {
        throw new Error(NOT_LOGGED, { cause })
    }
}
