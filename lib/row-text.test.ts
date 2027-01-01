import { describe, expect, test } from 'vitest'
import { rowText } from './row-text'

// G221: a thread has its subject as the key that groups it, in lower case and with no "Re:", and its senders as
// addresses. These are the values of today: the pin that gives the subject and the names turns this test red
describe('rowText (G221)', () => {
    test('the subject and the senders of a thread row', () => {
        const row = { subject: 'long talk', participants: 'ann@example.test,,bo@example.test' }
        expect(rowText(row)).toEqual({
            subject: 'long talk',
            sender: 'ann@example.test, bo@example.test',
        })
    })

    test('a thread row that has no value yet', () => {
        expect(rowText({})).toEqual({ subject: '', sender: '' })
    })
})
