import { describe, expect, test } from 'vitest'
import { deleteMessages, emptyFolder, MOST_AT_ONCE } from './delete-forever'

/** A server that gives these answers in turn, and the requests that it got. */
function server(...answers: [number, unknown?][]) {
    const asked: string[] = []
    const fetch = async (path: string, init?: { method?: string; body?: unknown }) => {
        asked.push(`${init?.method} ${path}${init?.body ? ` ${init.body}` : ''}`)
        const [status, body = {}] = answers.shift() ?? [500]
        return new Response(JSON.stringify(body), { status })
    }
    return { asked, fetch }
}

/** What the server says when it is asked: the folder of each message, and the folders that the person reads. */
function now(folders: Record<string, string>, readable = ['bin']) {
    const reads: string[][] = []
    return {
        reads,
        foldersOf: async (ids: string[]) => {
            reads.push(ids)
            return new Map(ids.flatMap(id => (folders[id] ? [[id, folders[id]]] : [])))
        },
        hasFolder: async (folder: string) => readable.includes(folder),
    }
}

const binned = (...ids: string[]) => ids.map(id => ({ id, folder: 'bin' }))
const inBin = (...ids: string[]) => Object.fromEntries(ids.map(id => [id, 'bin']))
const path = (id: string) => `DELETE /api/mailproto/messages/${id}`

describe('emptyFolder', () => {
    test('asks for parts until none is left, and tells the count of each', async () => {
        const { asked, fetch } = server(
            [200, { deleted: 100, more: true }],
            [200, { deleted: 20, more: false }]
        )
        const seen: number[] = []

        await emptyFolder(fetch, 'box', 'junk', done => seen.push(done))

        const request = 'POST /api/mailproto/mailboxes/box/empty {"folder":"junk"}'
        expect(asked).toEqual([request, request])
        expect(seen).toEqual([100, 120])
    })

    test('stops at a refusal, and at a server that deletes nothing and has more', async () => {
        const refused = server([403, { error: { code: 'forbidden' } }])
        await expect(emptyFolder(refused.fetch, 'box', 'trash', () => {})).rejects.toMatchObject({
            code: 'forbidden',
        })

        const stuck = server([200, { deleted: 0, more: true }])
        await expect(emptyFolder(stuck.fetch, 'box', 'trash', () => {})).rejects.toThrow()
        expect(stuck.asked).toHaveLength(1)
    })
})

describe('deleteMessages', () => {
    test('deletes one after the other', async () => {
        const { asked, fetch } = server([200], [200])
        const seen: number[] = []

        const result = await deleteMessages(fetch, now(inBin('a', 'b')), binned('a', 'b'), done =>
            seen.push(done)
        )

        expect(asked).toEqual([path('a'), path('b')])
        expect(seen).toEqual([1, 2])
        expect(result).toEqual({ moved: 0 })
    })

    test('reads the folders again directly before each part', async () => {
        const ids = Array.from({ length: MOST_AT_ONCE + 1 }, (_, at) => `m${at}`)
        const { asked, fetch } = server(...ids.map((): [number] => [200]))
        const state = now(inBin(...ids))
        const deletedAtRead: number[] = []
        const read = {
            ...state,
            foldersOf: (part: string[]) => {
                deletedAtRead.push(asked.length)
                return state.foldersOf(part)
            },
        }

        await deleteMessages(fetch, read, binned(...ids), () => {})

        expect(state.reads.map(part => part.length)).toEqual([MOST_AT_ONCE, 1])
        expect(deletedAtRead).toEqual([0, MOST_AT_ONCE])
    })

    test('leaves a message that moved out of the folder, and counts it', async () => {
        const { asked, fetch } = server([200])
        const state = now({ a: 'inbox', b: 'bin' }, ['bin', 'inbox'])

        const result = await deleteMessages(fetch, state, binned('a', 'b'), () => {})

        expect(asked).toEqual([path('b')])
        expect(result).toEqual({ moved: 1 })
    })

    test('a message that is gone is done, when the person still reads the folder', async () => {
        const { asked, fetch } = server([404])

        const result = await deleteMessages(fetch, now(inBin('b')), binned('a', 'b'), () => {})

        expect(asked).toEqual([path('b')])
        expect(result).toEqual({ moved: 0 })
    })

    test.each([
        ['at the read', {}, []],
        ['at the delete', inBin('a'), [404]],
    ] as const)('stops when the person lost the mailbox %s', async (_, folders, statuses) => {
        const { fetch } = server(...statuses.map((status): [number] => [status]))

        await expect(
            deleteMessages(fetch, now(folders, []), binned('a'), () => {})
        ).rejects.toThrow('You do not have this mailbox')
    })

    test('stops at a refusal', async () => {
        const { asked, fetch } = server([200], [500])

        await expect(
            deleteMessages(fetch, now(inBin('a', 'b', 'c')), binned('a', 'b', 'c'), () => {})
        ).rejects.toThrow()
        expect(asked).toHaveLength(2)
    })
})
