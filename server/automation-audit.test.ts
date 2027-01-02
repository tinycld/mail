// The entry of the audit log for a change of a rule, over fakes. No test can stop a real server between the write of an
// action and its entry, so the fake of `write` does what core does when the step runs again: it gives the stored answer.
import type { AuditDb } from '@tinycld/core/server/audit'
import { expect, test } from 'vitest'
import { applyChange, type StateChange } from './automation-actions'
import { logRuleChange } from './automation-audit'

interface State {
    id: string
    mailbox: string
    folder: string
    seen: boolean
    flagged: boolean
    _version: number
}

function fake({ kind = 'shared', owner = null as string | null } = {}) {
    const state: State = {
        id: 's1',
        mailbox: 'b1',
        folder: 'f1',
        seen: false,
        flagged: false,
        _version: 1,
    }
    const entries: Record<string, unknown>[] = []
    let failures = 0
    const db: AuditDb = {
        get: async () => ({ name: 'Olive Owner' }),
        async batch(operations) {
            if (failures > 0) {
                failures -= 1
                throw new Error('the server stops')
            }
            for (const { record } of operations) {
                if (entries.some(entry => entry.event_key === record.event_key)) {
                    throw Object.assign(new Error('taken'), {
                        code: 'conflict',
                        field: 'event_key',
                    })
                }
                entries.push({ ...record })
            }
        },
    }
    const tx = {
        find: async (collection: string) =>
            collection === 'mailproto/states' ? [{ ...state }] : [{ id: 'f2' }],
        async update(_collection: string, _id: string, set: Partial<State>) {
            Object.assign(state, set, { _version: state._version + 1 })
            return { ...state }
        },
    }
    /** One step of a run. It keeps the answer of its first write, as core does. */
    function step(change: StateChange, rule = 'r1') {
        let stored: { answer: unknown } | undefined
        const skipped: string[] = []
        const context = {
            rule: { id: rule },
            owner: { id: 'u1' },
            async write<T>(run: (given: never) => Promise<T>) {
                stored ??= { answer: await run(tx as never) }
                return stored.answer as T
            },
            skip(reason: string): never {
                skipped.push(reason)
                throw new Error(reason)
            },
        }
        const audit = (entry: Parameters<typeof logRuleChange>[1]) =>
            logRuleChange({ db, mailbox: async () => ({ kind, owner, name: 'support' }) }, entry)
        return () => applyChange(context, 'm1', 'Mark as read', change, audit)
    }
    return {
        state,
        entries,
        step,
        failNext: (times: number) => {
            failures = times
        },
    }
}

const NOT_LOGGED = 'The mail was changed, but the audit log did not get the entry.'

test('a change in a shared mailbox gets one entry with the owner, the rule and the way', async () => {
    const { step, entries } = fake()
    const run = step({ seen: true })

    await run()
    await run()

    expect(entries).toEqual([
        expect.objectContaining({
            actor: 'u1',
            actor_name: 'Olive Owner',
            via: 'rule',
            verb: 'updated',
            resource_type: 'mailproto/states',
            resource_id: 's1',
            resource_label: 'Mark as read: support',
            metadata: { rule: 'r1' },
        }),
    ])
})

test('a stop before the entry gives one entry at the next run, also after a change of another person', async () => {
    const { step, entries, state, failNext } = fake()
    const run = step({ seen: true })
    failNext(1)
    await expect(run()).rejects.toThrow(NOT_LOGGED)
    // Another member changes the state before the step runs again
    Object.assign(state, { seen: false, _version: 7 })

    await run()

    expect(entries).toHaveLength(1)
    expect(String(entries[0]?.event_key)).toContain('r1:2')
})

test('an entry that fails in each run leaves the change, and says so', async () => {
    const { step, entries, state, failNext } = fake()
    const run = step({ seen: true })
    failNext(2)

    await expect(run()).rejects.toThrow(NOT_LOGGED)
    await expect(run()).rejects.toThrow(NOT_LOGGED)

    expect(state.seen).toBe(true)
    expect(entries).toEqual([])
})

test('each change has its own entry: of two rules, and of one rule again later', async () => {
    const { step, entries, state } = fake()

    await step({ seen: true })()
    state.seen = false
    await step({ seen: true }, 'r2')()
    state.seen = false
    await step({ seen: true })()

    expect(entries.map(entry => (entry.metadata as { rule: string }).rule)).toEqual([
        'r1',
        'r2',
        'r1',
    ])
})

test('a state that is so already, and the own personal mailbox, get no entry', async () => {
    const shared = fake()
    shared.state.seen = true
    await shared.step({ seen: true })()
    expect(shared.entries).toEqual([])

    // The author of the rules of these steps is `u1`
    const own = fake({ kind: 'personal', owner: 'u1' })
    await own.step({ seen: true })()
    expect(own.state.seen).toBe(true)
    expect(own.entries).toEqual([])
})

test.each([
    ['of another person', 'u2'],
    ['with no owner', null],
])('a personal mailbox %s gets an entry with the name of its owner', async (_name, owner) => {
    const { step, entries } = fake({ kind: 'personal', owner })

    await step({ seen: true })()

    // The fake has one user name. The name that a person gave the mailbox is not in the label
    const label = owner === null ? 'Mark as read' : 'Mark as read: Olive Owner'
    expect(entries).toEqual([expect.objectContaining({ actor: 'u1', resource_label: label })])
})
