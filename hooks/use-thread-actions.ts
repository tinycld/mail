import type { FerrobaseCollection } from '@ferrobase/client'
import { createLiveQueryCollection, inArray } from '@tanstack/db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { atomic, performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { MOST_IN_LIST } from '../lib/list-scope'
import {
    moveChanges,
    type RowChange,
    type StateRow,
    seenChanges,
    starChanges,
    undoChanges,
} from '../lib/rows-to-change'
import type { SpecialFolder, ViewFolder } from '../lib/thread-view'
import type mailproto from '../shared/mailproto'
import { useMailCollections } from './use-mail-collections'
import { useMailboxes } from './use-mailboxes'

/**
 * The most rows of one action. One write is all or nothing, and the server stops a write of some thousand rows at its
 * time limit for the checks of each row, so a larger action is refused before it writes.
 */
export const MOST_CHANGES = 2000
const LOAD_MS = 15_000
const UNDO_MS = 8000
const FAILURE_MS = 8000

type States = FerrobaseCollection<typeof mailproto.states>
type Plan = (rows: StateRow[]) => RowChange[]

interface Job {
    threads: string[]
    plan: Plan
    /** The title of the message with Undo, for a move. */
    done?: string
}

class TooManyRows extends Error {}

const DONE: Record<SpecialFolder, string> = {
    inbox: 'Moved to inbox',
    archive: 'Archived',
    junk: 'Reported as spam',
    trash: 'Moved to trash',
    sent: 'Moved',
    drafts: 'Moved',
}

/** Waits for the rows. With no network the load has no end, so it has a limit. */
async function ready(load: Promise<unknown>) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the rows did not load')), LOAD_MS)
    })
    try {
        await Promise.race([load, late])
    } finally {
        clearTimeout(timer)
    }
}

const partsOf = (ids: string[]) =>
    Array.from({ length: Math.ceil(ids.length / MOST_IN_LIST) }, (_, part) =>
        ids.slice(part * MOST_IN_LIST, (part + 1) * MOST_IN_LIST)
    )

/** One update for the rows that get the same values: one for each row is slow for many rows. */
function writeChanges(states: States, changes: RowChange[]) {
    const alike = new Map<string, RowChange[]>()
    for (const change of changes) {
        const key = JSON.stringify(change.set)
        const group = alike.get(key)
        if (group) group.push(change)
        else alike.set(key, [change])
    }
    for (const group of alike.values()) {
        const ids = group.map(change => change.id)
        states.update(ids, drafts => {
            for (const draft of drafts) Object.assign(draft, group[0]?.set)
        })
    }
}

/**
 * Reads each state of the threads, and holds the rows while the one write runs: a change needs them in the store. A list
 * has only one state of each thread.
 */
async function changeStates(states: States, { threads, plan }: Job) {
    const held: { cleanup: () => Promise<void> }[] = []
    try {
        const rows: StateRow[] = []
        for (const part of partsOf(threads)) {
            const found = createLiveQueryCollection({
                query: q =>
                    q
                        .from({ state: states })
                        .where(({ state }) => inArray(state.thread, part))
                        .orderBy(({ state }) => state.id),
            })
            held.push(found)
            await ready(found.toArrayWhenReady())
            rows.push(...found.toArray)
            if (plan(rows).length > MOST_CHANGES) throw new TooManyRows()
        }
        const changes = plan(rows)
        if (changes.length > 0) {
            await performMutations(function* () {
                yield atomic(() => writeChanges(states, changes))
            })
        }
        return changes
    } finally {
        await Promise.all(held.map(found => found.cleanup()))
    }
}

function showFailure(error: unknown) {
    const isLarge = error instanceof TooManyRows
    if (!isLarge) logFailure('mail.actions', error)
    useToastStore.getState().addToast({
        title: isLarge
            ? 'Too many messages to change at once. Select fewer conversations.'
            : 'Your mail did not change. Try again.',
        variant: 'error',
        duration: FAILURE_MS,
    })
}

/** A thread with sent messages only has nothing to archive from All Mail, and the press must not be silent. */
function showNothingMoved() {
    useToastStore
        .getState()
        .addToast({ title: 'Nothing to move', variant: 'info', duration: FAILURE_MS })
}

function showUndo(title: string, undo: () => void) {
    const action = {
        label: 'Undo',
        onPress: () => {
            const { toasts, removeToast } = useToastStore.getState()
            const shown = toasts.find(toast => toast.action === action)
            if (shown) removeToast(shown.id)
            undo()
        },
    }
    useToastStore.getState().addToast({ title, action, variant: 'success', duration: UNDO_MS })
}

/** The actions on the state rows that threads have in the view `view`. */
export function useThreadActions(view: ViewFolder) {
    const { states } = useMailCollections()
    const { list: boxes } = useMailboxes()

    const { mutate } = useMutation({
        mutationFn: (job: Job) => changeStates(states, job),
        onSuccess: (changes: RowChange[], { done }: Job) => {
            if (!done) return
            if (changes.length === 0) return showNothingMoved()
            const threads = [...new Set(changes.map(change => change.thread))]
            showUndo(done, () => mutate({ threads, plan: rows => undoChanges(rows, changes) }))
        },
        onError: showFailure,
    })

    const run = (job: Job, onDone?: () => void) => mutate(job, { onSuccess: onDone })

    return {
        moveThreads: (threads: string[], special: SpecialFolder, onDone?: () => void) =>
            run(
                {
                    threads,
                    plan: rows => moveChanges(rows, view, special, boxes),
                    done: DONE[special],
                },
                onDone
            ),
        setSeen: (threads: string[], seen: boolean, onDone?: () => void) =>
            run({ threads, plan: rows => seenChanges(rows, view, seen, boxes) }, onDone),
        setStar: (threads: string[], on: boolean, onDone?: () => void) =>
            run({ threads, plan: rows => starChanges(rows, view, on, boxes) }, onDone),
    }
}

export type ThreadActions = ReturnType<typeof useThreadActions>
