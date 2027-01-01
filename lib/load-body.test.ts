// The body of a message when the server has not stored its HTML yet.
import { FerrobaseError } from '@ferrobase/client'
import { expect, test } from 'vitest'
import { loadBody } from './load-body'

const HTML = '<img data-src="https://example.test/a.png">'

function source(refusals: string[]) {
    const reads: string[] = []
    return {
        reads,
        id: 'm1',
        parts: [],
        signal: new AbortController().signal,
        serverFetch: async (path: string) => {
            reads.push(path)
            return new Response(HTML)
        },
        imageToken: async () => {
            const reason = refusals.shift()
            if (reason) throw new FerrobaseError('rejected', 'No.', undefined, { reason })
            return 'token'
        },
    }
}

test('one more read of the HTML gets the token that the first one did not get', async () => {
    const from = source(['body_not_ready'])
    const body = await loadBody(from)
    expect(body.html).toContain('t=token')
    expect(from.reads).toHaveLength(2)
})

test('with no token after the second read, the HTML shows with no remote picture', async () => {
    const from = source(['body_not_ready', 'body_not_ready'])
    const body = await loadBody(from)
    expect(body.html).toBe('<img>')
    expect(from.reads).toHaveLength(2)
})

test.each([
    [['not_found'], 1],
    [['body_not_ready', 'not_found'], 2],
])('another refusal of the token is an error: %j', async (refusals, reads) => {
    const from = source([...refusals])
    await expect(loadBody(from)).rejects.toThrow('No.')
    expect(from.reads).toHaveLength(reads)
})
