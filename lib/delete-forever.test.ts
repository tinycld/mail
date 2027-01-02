import { describe, expect, test } from 'vitest'
import { deleteMessages, emptyFolder } from './delete-forever'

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
    test('deletes one after the other; one that is gone is done', async () => {
        const { asked, fetch } = server([200], [404], [200])
        const seen: number[] = []

        await deleteMessages(fetch, ['a', 'b', 'c'], done => seen.push(done))

        expect(asked).toEqual([
            'DELETE /api/mailproto/messages/a',
            'DELETE /api/mailproto/messages/b',
            'DELETE /api/mailproto/messages/c',
        ])
        expect(seen).toEqual([1, 2, 3])
    })

    test('stops at a refusal', async () => {
        const { asked, fetch } = server([200], [500])

        await expect(deleteMessages(fetch, ['a', 'b', 'c'], () => {})).rejects.toThrow()
        expect(asked).toHaveLength(2)
    })
})
