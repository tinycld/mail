import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useNavigateBack } from '@tinycld/core/client/lib/use-navigate-back'
import { seenChanges } from '../lib/rows-to-change'
import { runAction } from '../lib/run-action'
import { type ActionId, actionsFor } from '../lib/thread-action-list'
import type { ViewFolder } from '../lib/thread-view'
import { useThreadShortcuts } from './use-mail-shortcuts'
import { useMailboxes } from './use-mailboxes'
import type { useThread } from './use-thread'
import { useThreadActions } from './use-thread-actions'

interface PageActions {
    id: string
    folder: ViewFolder
    rows: ReturnType<typeof useThread>['rows']
    canWrite: boolean
}

/** The actions and the keys of the page of a thread. */
export function usePageActions({ id, folder, rows, canWrite }: PageActions) {
    const back = useNavigateBack(() => packageHref('mail'))
    const { list: boxes } = useMailboxes()
    const actions = useThreadActions(folder)
    const states = rows.map(row => ({ ...row, thread: id, received_at: row.receivedAt }))
    const offered = actionsFor(folder, {
        isAllRead: seenChanges(states, folder, true, boxes).length === 0,
        isAllStarred: rows.some(row => row.flagged),
    })
    const act = (action: ActionId) => {
        // A star or "read" keeps the thread in its place, and the person reads on
        const stays = action === 'star' || action === 'unstar' || action === 'read'
        if (stays) return runAction(actions, action, [id])
        // The page must be gone before an unread message is marked as read again (`useMarkRead`)
        if (action === 'unread') {
            back()
            return runAction(actions, action, [id])
        }
        runAction(actions, action, [id], back)
    }
    const isShown = canWrite && rows.length > 0
    useThreadShortcuts(offered, isShown ? act : null, back)
    return { isShown, offered, act }
}
