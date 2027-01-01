import { describe, expect, it } from 'vitest'
import { needsCreatorRow, withCreatorAsOwner } from './creator-owner'

const ann = { principal: 'user:ann', role: 'member' as const }
const me = (role: 'owner' | 'reader') => ({ principal: 'user:me', role })

describe('the manager who makes a mailbox (G209)', () => {
    it('is an owner of it when the list does not have them', () => {
        expect(withCreatorAsOwner([ann], 'me')).toEqual([me('owner'), ann])
        expect(needsCreatorRow([ann], 'me')).toBe(true)
    })

    it('keeps the role that the list gives', () => {
        expect(withCreatorAsOwner([me('reader'), ann], 'me')).toEqual([me('reader'), ann])
        expect(needsCreatorRow([me('owner')], 'me')).toBe(false)
    })
})
