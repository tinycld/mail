import { FerrobaseError } from '@ferrobase/client'
import { describe, expect, test, vi } from 'vitest'
import { askToErase, tellEraseFailure } from './ask-erase'

/** A read of the state rows that answers when the test says so. */
function reading(messages: string[]) {
    let answer = () => {}
    const release = vi.fn(async () => {})
    const hold = () =>
        new Promise<{ rows: string[]; release: typeof release }>(done => {
            answer = () => done({ rows: messages, release })
        })
    return { hold, release, answer: () => answer() }
}

describe('askToErase', () => {
    test('asks with the messages of the rows', async () => {
        const read = reading(['one'])
        const ask = vi.fn()
        const done = askToErase({ hold: read.hold, pick: rows => rows, isGone: () => false, ask })
        read.answer()
        await done
        expect(ask).toHaveBeenCalledWith(['one'])
        expect(read.release).toHaveBeenCalled()
    })

    // The next person must not get the question of the one before
    test('asks nothing when the person signed out during the read', async () => {
        const read = reading(['one'])
        const ask = vi.fn()
        let isGone = false
        const done = askToErase({ hold: read.hold, pick: rows => rows, isGone: () => isGone, ask })
        isGone = true
        read.answer()
        await done
        expect(ask).not.toHaveBeenCalled()
        expect(read.release).toHaveBeenCalled()
    })
})

describe('tellEraseFailure', () => {
    test('tells the person that nothing was deleted', () => {
        const show = vi.fn()
        tellEraseFailure(new Error('the rows did not load'), show)
        expect(show).toHaveBeenCalledWith('The messages could not be read. Nothing was deleted.')
    })

    test('says nothing after a sign-out', () => {
        const show = vi.fn()
        tellEraseFailure(new FerrobaseError('other_user', 'gone'), show)
        expect(show).not.toHaveBeenCalled()
    })
})
