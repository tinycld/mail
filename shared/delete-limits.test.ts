import { describe, expect, it } from 'vitest'
import { deleteRefusal, MOST_MEMBER_ROWS, MOST_MESSAGES } from './delete-limits'

describe('deleteRefusal', () => {
    it('takes a mailbox at the limits', () => {
        const atLimit = { messages: MOST_MESSAGES, memberRows: MOST_MEMBER_ROWS }
        expect(deleteRefusal(atLimit)).toBeNull()
    })

    it('refuses one message more', () => {
        expect(deleteRefusal({ messages: MOST_MESSAGES + 1, memberRows: 1 })).toContain(
            `more than ${MOST_MESSAGES} messages`
        )
    })

    it('refuses one member row more', () => {
        expect(deleteRefusal({ messages: 0, memberRows: MOST_MEMBER_ROWS + 1 })).toContain(
            `more than ${MOST_MEMBER_ROWS} members`
        )
    })
})
