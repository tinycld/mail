import { useCallback } from 'react'
import { openThread } from '../lib/mail-href'
import { runAction } from '../lib/run-action'
import { type ActionId, actionsFor } from '../lib/thread-action-list'
import type { ViewFolder } from '../lib/thread-view'
import { useMailPlaceStore } from '../stores/mail-place-store'
import { useMailSelectionStore } from '../stores/mail-selection-store'
import { useBackEndsSelection } from './use-back-ends-selection'
import { useFocusedIndex, useListShortcuts } from './use-mail-shortcuts'
import { useSelection } from './use-selection'
import { useThreadActions } from './use-thread-actions'
import type { ThreadRowData } from './use-thread-list'
import { useWritableMailboxes } from './use-writable-mailboxes'

interface ListActions {
    list: string
    folder: ViewFolder
    mailboxes: string[]
    rows: ThreadRowData[]
}

/** The selection, the keys and the actions of a list of threads. */
export function useListActions({ list, folder, mailboxes, rows }: ListActions) {
    const writable = useWritableMailboxes(mailboxes)
    const canWrite = (mailbox: string) => writable.has(mailbox)
    const threads = rows.map(row => row.thread)
    const selectable = rows.filter(row => canWrite(row.mailbox)).map(row => row.thread)
    const selection = useSelection(list, selectable)
    // Stable: a new listener of Back at each render would come before the one of an open menu
    const select = useMailSelectionStore(s => s.select)
    const clear = useCallback(() => select(list, []), [select, list])
    useBackEndsSelection(selection.isSelecting, clear)
    const focusIndex = useFocusedIndex(list, threads)
    const focused = threads[focusIndex]
    const ofFocus = focused !== undefined && selectable.includes(focused) ? [focused] : []
    // What the keys and the buttons work on: the selected rows, or else the row of the focus
    const targets = selection.isSelecting ? selection.selected : ofFocus
    const targetRows = rows.filter(row => targets.includes(row.thread))
    const offered = actionsFor(folder, {
        isAllRead: targetRows.every(row => !row.isUnread),
        isAllStarred: targetRows.length > 0 && targetRows.every(row => row.isStarred),
    })
    const actions = useThreadActions(folder)
    const run = (id: ActionId, chosen: string[]) =>
        runAction(actions, id, chosen, () => selection.unselect(chosen))
    useListShortcuts({
        list,
        rows: threads,
        open: index => {
            const row = rows[index]
            if (!row) return
            // As a press does: Back finds the row again
            useMailPlaceStore.getState().keep({ list, row: row.id, index })
            openThread(row.thread, folder)
        },
        select: selectable.length > 0 ? selection : null,
        actions: offered,
        act: targets.length > 0 ? id => run(id, targets) : null,
    })
    return {
        canWrite,
        selection,
        offered,
        focused,
        focusIndex,
        run,
        /** Changes when a row must draw itself again. */
        drawn: `${selection.selected.join(' ')}:${focused}:${writable.size}`,
    }
}
