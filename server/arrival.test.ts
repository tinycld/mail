// The job of an arrival and the job that deletes old rows, over a `db` in memory. A server test cannot run a job a second
// time, make a read fail, or hold 250 old rows.
import { expect, test } from 'vitest'
import {
    deleteMailboxArrivals,
    deleteOldArrivals,
    deleteOrphanArrivals,
    startArrival,
    writeArrival,
} from './arrival'

type Row = Record<string, unknown>

function fakeDb(tables: Record<string, Row[]>) {
    const created: Row[] = []
    const asked: { collection: string; fields: readonly string[] }[] = []
    const tx = {
        async get(collection: string, id: string, { fields }: { fields: readonly string[] }) {
            asked.push({ collection, fields })
            return tables[collection]?.find(row => row.id === id) ?? null
        },
        async create(collection: string, record: Row) {
            if (tables[collection]?.some(row => row.id === record.id)) throw new Error('conflict')
            created.push(record)
            tables[collection] = [...(tables[collection] ?? []), record]
        },
    }
    const db = { transaction: <T>(run: (given: typeof tx) => Promise<T>) => run(tx) }
    return { db: db as unknown as Parameters<typeof writeArrival>[0], created, asked }
}

const message = {
    id: 'm1',
    mailbox: 'b1',
    thread: 't1',
    from_address: 'ann@example.test',
    from_name: 'Ann',
    subject: 'Lunch',
    has_attachments: false,
    reasons: 'app_automatic',
    received_at: 1000,
    delivered_to: 'a1',
}

const tables = () => ({
    'mailproto/messages': [message],
    'mailproto/addresses': [{ id: 'a1', local_part: 'support', domain: 'd1' }],
    'mailproto/domains': [{ id: 'd1', name: 'example.test' }],
})

test('the job writes one row, and a second run writes nothing', async () => {
    const { db, created, asked } = fakeDb(tables())

    await writeArrival(db, 'm1')
    await writeArrival(db, 'm1')

    expect(created).toEqual([
        {
            id: 'm1',
            message: 'm1',
            mailbox: 'b1',
            thread: 't1',
            from_address: 'ann@example.test',
            from_name: 'Ann',
            subject: 'Lunch',
            has_attachments: false,
            is_automatic: true,
            received_at: 1000,
            delivered_to: 'a1',
            delivered_address: 'support@example.test',
        },
    ])
    const fields = asked.flatMap(read => read.fields)
    for (const large of ['body_text', 'attachment_text', 'parts', 'raw', 'html']) {
        expect(fields).not.toContain(large)
    }
})

test('a copy with no address, and a catch-all, have no address', async () => {
    const none = fakeDb({ 'mailproto/messages': [{ ...message, delivered_to: null }] })
    await writeArrival(none.db, 'm1')
    expect(none.created).toMatchObject([{ delivered_to: null, delivered_address: '' }])

    const all = tables()
    all['mailproto/addresses'] = [{ id: 'a1', local_part: '*', domain: 'd1' }]
    const catchAll = fakeDb(all)
    await writeArrival(catchAll.db, 'm1')
    expect(catchAll.created).toMatchObject([{ delivered_to: 'a1', delivered_address: '' }])
})

// Also a mailbox that is gone: its delete takes its messages
test('a message that is gone ends the job with no row and no error', async () => {
    const { db, created } = fakeDb({})
    await writeArrival(db, 'm1')
    expect(created).toEqual([])
})

test('a read that fails makes the job fail, and no row says "not automatic"', async () => {
    const db = {
        transaction: () => Promise.reject(new Error('storage')),
    } as unknown as Parameters<typeof writeArrival>[0]
    await expect(writeArrival(db, 'm1')).rejects.toThrow('storage')
})

test('the payload of the job has the id of the message and nothing else', async () => {
    const calls: unknown[][] = []
    const jobs = {
        async enqueue(...args: unknown[]) {
            calls.push(args)
            return 'j1'
        },
    } as unknown as Parameters<typeof startArrival>[0]

    await startArrival(jobs, { message: 'm1', mailbox: 'b1' } as { message: string })

    expect(calls).toEqual([['mail-arrival', { message: 'm1' }, { key: 'mail-arrival:m1' }]])
})

/** `count` arrival rows with ids in their order. `messages` are the ids of the messages that are there. */
function fakeRows(count: number, messages: readonly string[] = []) {
    const name = (at: number) => `r${String(at).padStart(4, '0')}`
    let rows = Array.from({ length: count }, (_, at) => ({
        id: name(at),
        mailbox: at % 2 === 0 ? 'even' : 'odd',
        received_at: at,
    }))
    const batches: number[] = []
    type Test = { _eq?: string; _gt?: string; _lt?: number; _in?: string[] }
    const passes = (value: unknown, test: Test) =>
        (test._eq === undefined || value === test._eq) &&
        (test._gt === undefined || String(value) > test._gt) &&
        (test._lt === undefined || Number(value) < test._lt) &&
        (test._in === undefined || test._in.includes(String(value)))
    const db = {
        async find(
            collection: string,
            { where, limit }: { where: Record<string, Test>; limit: number }
        ) {
            const table: Record<string, unknown>[] =
                collection === 'mail/arrivals' ? rows : messages.map(id => ({ id }))
            return table
                .filter(row =>
                    Object.entries(where).every(([field, test]) => passes(row[field], test))
                )
                .slice(0, limit)
        },
        async batch(operations: readonly { id: string }[]) {
            batches.push(operations.length)
            const gone = new Set(operations.map(operation => operation.id))
            rows = rows.filter(row => !gone.has(row.id))
        },
    }
    return {
        db: db as unknown as Parameters<typeof deleteOldArrivals>[0],
        batches,
        left: () => rows.map(row => row.id),
    }
}

const never = () => false
const always = () => true

test('old rows go in bounded parts', async () => {
    const { db, batches, left } = fakeRows(300)
    expect(await deleteOldArrivals(db, 250, never)).toBe(false)
    expect(batches).toEqual([100, 100, 50])
    expect(left()).toHaveLength(50)
})

test('a run that is out of time says that rows are left', async () => {
    const { db, batches, left } = fakeRows(250)
    expect(await deleteOldArrivals(db, 1000, always)).toBe(true)
    expect(batches).toEqual([100])
    expect(left()).toHaveLength(150)
})

test('the rows of a deleted mailbox go in bounded parts, and a second run does no harm', async () => {
    const { db, batches, left } = fakeRows(250)
    expect(await deleteMailboxArrivals(db, 'even', never)).toBe(false)
    expect(await deleteMailboxArrivals(db, 'even', never)).toBe(false)
    expect(batches).toEqual([100, 25])
    expect(left()).toHaveLength(125)
})

test('the rows whose message is gone go, also behind the first part', async () => {
    const { db, batches, left } = fakeRows(250, ['r0000', 'r0150'])
    expect(await deleteOrphanArrivals(db, '', never)).toBeNull()
    expect(left()).toEqual(['r0000', 'r0150'])
    expect(batches).toEqual([99, 99, 50])

    expect(await deleteOrphanArrivals(db, '', never)).toBeNull()
    expect(left()).toEqual(['r0000', 'r0150'])
})

test('a run that is out of time gives the id to go on after', async () => {
    const { db, left } = fakeRows(250)
    const after = await deleteOrphanArrivals(db, '', always)
    expect(after).toBe('r0099')
    expect(await deleteOrphanArrivals(db, String(after), never)).toBeNull()
    expect(left()).toEqual([])
})
