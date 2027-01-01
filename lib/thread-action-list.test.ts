import { describe, expect, test } from 'vitest'
import { actionsFor } from './thread-action-list'

const chosen = { isAllRead: false, isAllStarred: false }

describe('actionsFor', () => {
    // The thread would leave Sent, and a sent message has nothing to archive
    test('the view Sent offers no Archive', () => {
        expect(actionsFor('sent', chosen)).toEqual(['junk', 'trash', 'read', 'star'])
    })

    test('the inbox offers Archive', () => {
        expect(actionsFor('inbox', chosen)).toContain('archive')
    })
})
