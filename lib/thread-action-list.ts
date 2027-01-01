// The actions that a view offers for the chosen threads. The toolbars and the keys take them from here

import type { ViewFolder } from './thread-view'

export type ActionId =
    | 'archive'
    | 'junk'
    | 'notJunk'
    | 'trash'
    | 'inbox'
    | 'read'
    | 'unread'
    | 'star'
    | 'unstar'

export interface Chosen {
    isAllRead: boolean
    isAllStarred: boolean
}

export function actionsFor(view: ViewFolder, { isAllRead, isAllStarred }: Chosen): ActionId[] {
    const moves: ActionId[] = []
    // A thread would leave Sent, and a sent message has nothing to archive
    if (view !== 'archive' && view !== 'sent') moves.push('archive')
    moves.push(view === 'junk' ? 'notJunk' : 'junk')
    if (view !== 'trash') moves.push('trash')
    if (view === 'archive' || view === 'trash' || view === 'all') moves.push('inbox')
    return [...moves, isAllRead ? 'unread' : 'read', isAllStarred ? 'unstar' : 'star']
}

export const ACTION_LABELS: Record<ActionId, string> = {
    archive: 'Archive',
    junk: 'Report spam',
    notJunk: 'Not spam',
    trash: 'Move to trash',
    inbox: 'Move to inbox',
    read: 'Mark as read',
    unread: 'Mark as unread',
    star: 'Add star',
    unstar: 'Remove star',
}
