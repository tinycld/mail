import { describe, expect, it } from 'vitest'
import { deleteRefusal, MOST_MEMBER_ROWS } from './delete-limits'

describe('deleteRefusal', () => {
    it('takes a mailbox at the limit', () => {
        expect(deleteRefusal({ memberRows: MOST_MEMBER_ROWS })).toBeNull()
    })

    it('refuses one member row more', () => {
        expect(deleteRefusal({ memberRows: MOST_MEMBER_ROWS + 1 })).toContain(
            `more than ${MOST_MEMBER_ROWS} members`
        )
    })
})
