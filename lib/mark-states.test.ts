import { FerrobaseError } from '@ferrobase/client'
import { describe, expect, test } from 'vitest'
import { markStates } from './mark-states'

const ids = (count: number) => Array.from({ length: count }, (_, at) => `state-${at}`)

/** A write that keeps what it was asked for, and fails as `failure` says. */
function writer(failure: (asked: string[]) => string | null = () => null) {
    const calls: string[][] = []
    const stored: string[] = []
    const write = async (asked: string[]) => {
        calls.push(asked)
        const code = failure(asked)
        if (code) throw new FerrobaseError(code, `${code} of ${asked.length}`)
        stored.push(...asked)
    }
    return { write, calls, stored }
}

describe('markStates', () => {
    test('sends 250 marks in 3 parts, one after the other', async () => {
        let running = 0
        const sizes: number[] = []
        await markStates(ids(250), async asked => {
            running += 1
            expect(running).toBe(1)
            sizes.push(asked.length)
            await Promise.resolve()
            running -= 1
        })
        expect(sizes).toEqual([100, 100, 50])
    })

    test('sends each mark of a refused write alone', async () => {
        const { write, calls, stored } = writer(asked => (asked.length > 1 ? 'forbidden' : null))
        await markStates(ids(3), write)
        expect(calls).toEqual([ids(3), ['state-0'], ['state-1'], ['state-2']])
        expect(stored).toEqual(ids(3))
    })

    test('keeps the others when one alone is refused, and gives one error', async () => {
        const { write, stored } = writer(asked => (asked.includes('state-1') ? 'not_found' : null))
        await expect(markStates(ids(3), write)).rejects.toMatchObject({ message: 'not_found of 1' })
        expect(stored).toEqual(['state-0', 'state-2'])
    })

    test('goes on with the next part after a refusal', async () => {
        const { write, stored } = writer(asked => (asked.includes('state-0') ? 'forbidden' : null))
        await expect(markStates(ids(150), write)).rejects.toThrow('forbidden of 1')
        expect(stored).toEqual(ids(150).slice(1))
    })

    test('does not send a refused mark of one again', async () => {
        const { write, calls } = writer(() => 'forbidden')
        await expect(markStates(ids(1), write)).rejects.toThrow('forbidden of 1')
        expect(calls).toHaveLength(1)
    })

    test.each([
        'offline',
        'closed',
        'unknown_outcome',
        'other_user',
        'signed_out',
    ])('sends nothing after a write that ended with %s', async code => {
        const { write, calls } = writer(() => code)
        await expect(markStates(ids(250), write)).rejects.toMatchObject({ code })
        expect(calls).toHaveLength(1)
    })

    test('sends nothing after a failure of the app itself', async () => {
        let calls = 0
        const broken = async () => {
            calls += 1
            throw new Error('a defect')
        }
        await expect(markStates(ids(3), broken)).rejects.toThrow('a defect')
        expect(calls).toBe(1)
    })
})
