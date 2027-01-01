import { describe, expect, it } from 'vitest'
import { viewerRole } from './viewer-role'

const rows = [
    { user: 'me', group_id: null, role: 'reader' as const },
    { user: null, group_id: 'crew', role: 'owner' as const },
    { user: 'ann', group_id: null, role: 'member' as const },
]

describe('viewerRole', () => {
    it('is the highest role of the direct row and of the groups', () => {
        expect(viewerRole(rows, 'me', new Set(['crew']))).toBe('owner')
        expect(viewerRole(rows, 'me', new Set())).toBe('reader')
    })

    it('is null with no row', () => {
        expect(viewerRole(rows, 'bob', new Set())).toBeNull()
    })
})
