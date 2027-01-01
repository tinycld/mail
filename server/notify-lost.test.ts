// The chain of jobs that takes the notifications of a mailbox from the people who lost it. 401 rows need 401 windows on a
// server, so the rows and the queue of jobs are in memory here. The queue drops a job whose key waits, as Ferrobase does.
import { describe, expect, test } from 'vitest'
import {
    type LostJob,
    type LostStore,
    lostJob,
    mayLose,
    removeOrphans,
    withdrawLost,
} from './notify-lost'

const MAILBOX = 'box'
const ids = Array.from({ length: 401 }, (_, at) => `m${String(at).padStart(4, '0')}`)

function world() {
    const users = new Map(ids.map(id => [id, ['stays', 'first', 'second']]))
    const readers = new Set(['stays', 'first', 'second'])
    const waiting: { job: LostJob; key: string }[] = []
    const withdrawn: string[] = []
    const enqueue = async (job: LostJob, key: string) => {
        if (!waiting.some(other => other.key === key)) waiting.push({ job, key })
    }
    const store: LostStore = {
        rows: async (after, most) =>
            ids
                .filter(id => id > after && users.has(id))
                .slice(0, most)
                .map(id => ({ id, users: users.get(id) ?? [] })),
        readers: async () => new Set(readers),
        transaction: run =>
            run({
                withdraw: async (record, lost) => {
                    for (const user of lost) withdrawn.push(`${record.id}:${user}`)
                },
                setUsers: async (id, kept) => {
                    users.set(id, kept)
                },
                remove: async id => {
                    users.delete(id)
                },
                enqueue,
            }),
    }
    const runAt = async (at: number) => {
        const [next] = waiting.splice(at, 1)
        await withdrawLost(store, next.job)
    }
    const remove = async (user: string) => {
        readers.delete(user)
        const { job, key } = lostJob(MAILBOX)
        await enqueue(job, key)
    }
    return { users, withdrawn, waiting, remove, runAt }
}

describe('two people who lose the mailbox one after the other', () => {
    test('both lose each of 401 notifications', async () => {
        const { users, waiting, remove, runAt } = world()
        await remove('first')
        // Two parts of the chain of the first person ran, and the third one waits
        await runAt(0)
        await runAt(0)
        await remove('second')
        // The job of the second person runs before the third part of the first one
        await runAt(1)
        while (waiting.length > 0) await runAt(0)
        expect([...users.values()].filter(kept => kept.join() !== 'stays')).toEqual([])
    })
})

// A job that finds nothing to do is gone from the server before a test can see it, so the choice is tested here
test('only another user or group of a member row can take a person the mailbox', () => {
    const row = { mailbox: MAILBOX, user: 'ann', group_id: '' }
    expect(mayLose(row, { ...row })).toBe(false)
    expect(mayLose(row, { ...row, user: 'bob' })).toBe(true)
    expect(mayLose(row, { ...row, group_id: 'staff' })).toBe(true)
})

test('the row of a notification of many mails is of the mailbox', async () => {
    const { withdrawn } = await (async () => {
        const found: string[] = []
        const store: LostStore = {
            rows: async after => (after === '' ? [{ id: MAILBOX, users: ['gone'] }] : []),
            readers: async () => new Set<string>(),
            transaction: run =>
                run({
                    withdraw: async record => {
                        found.push(`${record.collection}:${record.id}`)
                    },
                    setUsers: async () => {},
                    remove: async () => {},
                    enqueue: async () => {},
                }),
        }
        await withdrawLost(store, { mailbox: MAILBOX })
        return { withdrawn: found }
    })()
    expect(withdrawn).toEqual([`mailproto/mailboxes:${MAILBOX}`])
})

test('a row that nobody is left in goes', async () => {
    const { users, remove, waiting, runAt } = world()
    for (const user of ['stays', 'first', 'second']) await remove(user)
    while (waiting.length > 0) await runAt(0)
    expect(users.size).toBe(0)
})

// No function deletes one message for good while its mailbox stays, so the daily pass is tested here
test('the daily pass takes the notification and the row of a record that is gone', async () => {
    const rows = [
        { id: 'gone', mailbox: MAILBOX },
        { id: 'here', mailbox: MAILBOX },
        { id: 'oldbox', mailbox: 'oldbox' },
    ]
    const taken: string[] = []
    await removeOrphans(
        {
            rows: async after => rows.filter(row => row.id > after),
            found: async (collection, ids) =>
                new Set(ids.filter(id => collection === 'mailproto/messages' && id === 'here')),
            transaction: run =>
                run({
                    withdraw: async record => {
                        taken.push(`${record.collection}:${record.id}`)
                    },
                    remove: async id => {
                        taken.push(`row:${id}`)
                    },
                    goOn: async () => {},
                }),
        },
        ''
    )
    expect(taken).toEqual([
        'mailproto/messages:gone',
        'row:gone',
        'mailproto/mailboxes:oldbox',
        'row:oldbox',
    ])
})
