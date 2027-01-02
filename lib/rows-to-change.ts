// Which state rows an action of a thread writes, and with what. A row is the mark of one message in one folder

import type { SpecialFolder, ViewFolder } from './thread-view'

export interface StateRow {
    id: string
    thread?: string | null
    mailbox: string
    folder: string
    seen?: boolean
    flagged?: boolean
    received_at: number
    /** There on a row of the server. A delete for good names the message. */
    message?: string
}

export interface RowValues {
    folder?: string
    seen?: boolean
    flagged?: boolean
}

export interface RowChange {
    id: string
    thread: string
    set: RowValues
    before: RowValues
}

export interface ActionBox {
    id: string
    folders: Partial<Record<SpecialFolder, string>>
}

type ThreadRow = StateRow & { thread: string }

const foldersOf = (row: StateRow, boxes: readonly ActionBox[]) =>
    boxes.find(box => box.id === row.mailbox)?.folders ?? {}

/** A draft has no thread, and no action of a thread changes it. */
const ofThreads = (rows: readonly StateRow[], boxes: readonly ActionBox[]) =>
    rows.filter(
        (row): row is ThreadRow => !!row.thread && row.folder !== foldersOf(row, boxes).drafts
    )

/**
 * The rows of the open folder. All Mail and Starred leave out junk and trash, as their lists do: a move there must not
 * bring a binned message back. A thread with no other row is open by a link, and then the action is for all of it.
 */
function inView(rows: readonly StateRow[], view: ViewFolder, boxes: readonly ActionBox[]) {
    const all = ofThreads(rows, boxes)
    if (view !== 'all' && view !== 'starred') {
        return all.filter(row => row.folder === foldersOf(row, boxes)[view])
    }
    const listed = all.filter(row => {
        const { junk, trash } = foldersOf(row, boxes)
        return row.folder !== junk && row.folder !== trash
    })
    const threads = new Set(listed.map(row => row.thread))
    return [...listed, ...all.filter(row => !threads.has(row.thread))]
}

function changesOf(rows: ThreadRow[], setOf: (row: ThreadRow) => RowValues | null) {
    return rows.flatMap((row): RowChange[] => {
        const set = setOf(row)
        if (!set) return []
        const keys = Object.keys(set) as (keyof RowValues)[]
        const before = Object.fromEntries(keys.map(key => [key, row[key]])) as RowValues
        return [{ id: row.id, thread: row.thread, set, before }]
    })
}

export function moveChanges(
    rows: readonly StateRow[],
    view: ViewFolder,
    special: SpecialFolder,
    boxes: readonly ActionBox[]
) {
    // From a list of all folders, a sent message stays in Sent, except in the trash: a binned thread leaves Sent
    const keepsSent = (view === 'all' || view === 'starred') && special !== 'trash'
    return changesOf(inView(rows, view, boxes), row => {
        const folders = foldersOf(row, boxes)
        const folder = folders[special]
        if (keepsSent && row.folder === folders.sent) return null
        return folder && folder !== row.folder ? { folder } : null
    })
}

export function seenChanges(
    rows: readonly StateRow[],
    view: ViewFolder,
    seen: boolean,
    boxes: readonly ActionBox[]
) {
    return changesOf(inView(rows, view, boxes), row => (!!row.seen === seen ? null : { seen }))
}

/** The last message of each thread, in the rows of `rows`. */
function lastOfEach(rows: ThreadRow[]) {
    const last = new Map<string, ThreadRow>()
    for (const row of rows) {
        const known = last.get(row.thread)
        if (!known || row.received_at > known.received_at) last.set(row.thread, row)
    }
    return [...last.values()]
}

/**
 * On marks the last message of the open folder, when the folder shows no mark for the thread yet. Off clears each marked
 * message of the thread, also in another folder: a list shows the star while one message of the thread has it.
 */
export function starChanges(
    rows: readonly StateRow[],
    view: ViewFolder,
    on: boolean,
    boxes: readonly ActionBox[]
) {
    if (!on) return changesOf(ofThreads(rows, boxes), row => (row.flagged ? { flagged: on } : null))
    const shown = inView(rows, view, boxes)
    const marked = new Set(shown.filter(row => row.flagged).map(row => row.thread))
    return changesOf(lastOfEach(shown.filter(row => !marked.has(row.thread))), () => ({
        flagged: on,
    }))
}

/** Puts each row back, and leaves a row that no longer has the values of the action. */
export function undoChanges(rows: readonly StateRow[], done: readonly RowChange[]) {
    const now = new Map(rows.map(row => [row.id, row]))
    return done.flatMap((change): RowChange[] => {
        const row = now.get(change.id)
        const keys = Object.keys(change.set) as (keyof RowValues)[]
        if (!row || keys.some(key => row[key] !== change.set[key])) return []
        return [{ id: change.id, thread: change.thread, set: change.before, before: change.set }]
    })
}
