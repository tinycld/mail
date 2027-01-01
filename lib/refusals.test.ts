import { describe, expect, it } from 'vitest'
import { takenText } from './refusals'

describe('takenText', () => {
    it('names the address of one domain only', () => {
        expect(takenText('sales', ['example.test'])).toBe('sales@example.test exists already')
        expect(takenText('sales', ['a.test', 'b.test'])).toBe(
            'One of these addresses exists already'
        )
    })
})
