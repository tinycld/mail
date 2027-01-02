// The view that the page of a thread acts in. A list does not use this: a thread that moved away from its folder must not
// change by an action of that list

import type { ActionBox, StateRow } from './rows-to-change'
import type { ViewFolder } from './thread-view'

/**
 * `folder` is that of the address. With no row of the thread there, as after a move by another member, the page acts as
 * All Mail. With no rows or no folders yet, it does not decide, and gives `folder`.
 */
export function pageView(
    rows: readonly StateRow[],
    folder: ViewFolder,
    boxes: readonly ActionBox[]
): ViewFolder {
    if (folder === 'all' || folder === 'starred') return folder
    const placed = rows.flatMap(row => {
        const box = boxes.find(other => other.id === row.mailbox)
        return box ? [{ folder: row.folder, wanted: box.folders[folder] }] : []
    })
    if (placed.length === 0) return folder
    return placed.some(row => row.folder === row.wanted) ? folder : 'all'
}

/** `pageView` of the first rows that it gets. An action of several parts must not change its view after the first one. */
export function decidedPageView(folder: ViewFolder, boxes: readonly ActionBox[]) {
    let decided: ViewFolder | undefined
    return (rows: readonly StateRow[]) => {
        decided ??= pageView(rows, folder, boxes)
        return decided
    }
}
