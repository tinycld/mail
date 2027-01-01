import { FerrobaseError } from '@ferrobase/client'
import { describe, expect, it } from 'vitest'
import { deleteFailure, takenText } from './refusals'

describe('deleteFailure', () => {
    it('says that a delete past a limit of the server kept the mailbox', () => {
        for (const code of ['hook_timeout', 'write_too_large', 'timeout']) {
            expect(deleteFailure(new FerrobaseError(code, 'x'))).toMatchObject({
                name: 'UserError',
                message: 'The mailbox was not deleted. It is too large to delete here.',
            })
        }
    })

    it('gives on another error', () => {
        const error = new FerrobaseError('offline', 'x')
        expect(deleteFailure(error)).toBe(error)
    })
})

describe('takenText', () => {
    it('names the address of one domain only', () => {
        expect(takenText('sales', ['example.test'])).toBe('sales@example.test exists already')
        expect(takenText('sales', ['a.test', 'b.test'])).toBe(
            'One of these addresses exists already'
        )
    })
})
