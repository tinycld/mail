import path from 'node:path'
import { serverNotificationTypes } from '@tinycld/core/lib/packages/server-notification-types'
import { describe, expect, it } from 'vitest'
import manifest from '../manifest'

// Every notification type the server sends needs a switch in Settings →
// Notifications, or a user cannot turn it off. The switches come from the
// manifest's notificationTypes.
describe('mail notification types', () => {
    it('declares every notification type the server sends', () => {
        const { types, unresolved } = serverNotificationTypes(path.join(__dirname, '..', 'server'))
        const declared = new Set((manifest.notificationTypes ?? []).map(t => t.type))
        expect([...unresolved]).toEqual([])
        expect(types.size).toBeGreaterThan(0)
        expect([...types].filter(t => !declared.has(t))).toEqual([])
    })
})
