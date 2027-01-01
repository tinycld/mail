import { useDb } from '@tinycld/core/client/lib/data-context'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { type ActionVerb, partialText } from '../lib/action-texts'
import {
    offerRetry,
    offerUndo,
    progressToast,
    showError,
    showNotice,
    showWait,
} from '../lib/action-toasts'
import { Busy, type Change, changeStates, Refused, Stopped } from '../lib/change-states'
import {
    moveChanges,
    type RowChange,
    seenChanges,
    starChanges,
    undoChanges,
} from '../lib/rows-to-change'
import type { SpecialFolder, ViewFolder } from '../lib/thread-view'
import { MOST_STATES_IN_A_WRITE } from '../shared/write-limits'
import { useMailActionStore } from '../stores/mail-action-store'
import { useMailCollections } from './use-mail-collections'
import { useMailboxes } from './use-mailboxes'

interface Job extends Change {
    verb: ActionVerb
    /** The title of the message with Undo, for a move. */
    done?: string
    /** What the parts before a "Try again" changed. */
    earlier?: RowChange[]
}

const DONE: Record<SpecialFolder, string> = {
    inbox: 'Moved to inbox',
    archive: 'Archived',
    junk: 'Reported as spam',
    trash: 'Moved to trash',
    sent: 'Moved',
    drafts: 'Moved',
}

/** False, with a message, when the action must wait for the large one that runs. */
function canRun(threads: string[], isLarge: boolean) {
    const mustWait = useMailActionStore.getState().mustWait(threads, isLarge)
    if (mustWait) showWait()
    return !mustWait
}

const threadsOf = (changes: RowChange[]) => [...new Set(changes.map(change => change.thread))]

const undoJob = (changes: RowChange[]): Job => ({
    threads: threadsOf(changes),
    plan: rows => undoChanges(rows, changes),
    verb: 'Undoing',
})

/** The message with Undo for a move that changed something. */
function showUndo(job: Job, changes: RowChange[], run: (job: Job) => void, also?: () => void) {
    if (!job.done || changes.length === 0) return null
    return offerUndo(job.done, () => {
        const undo = undoJob(changes)
        if (!canRun(undo.threads, changes.length > MOST_STATES_IN_A_WRITE)) return false
        also?.()
        run(undo)
        return true
    })
}

/** What changed and what did not, with "Try again" for the rest only. The finished parts can be undone. */
function showStopped(stopped: Stopped, job: Job, run: (job: Job) => void) {
    logFailure('mail.actions', stopped.cause)
    const earlier = job.earlier ?? []
    const changed = [...earlier, ...stopped.written]
    const title = partialText(changed.length, earlier.length + stopped.total)
    let takeUndo: (() => void) | null = null
    const takeRetry = offerRetry(title, () => {
        const rest = { ...job, threads: stopped.rest, earlier: changed }
        if (!canRun(rest.threads, true)) return false
        takeUndo?.()
        run(rest)
        return true
    })
    takeUndo = showUndo(job, changed, run, takeRetry)
}

function showFailure(error: unknown, job: Job, run: (job: Job) => void) {
    if (error instanceof Busy) return showWait()
    if (error instanceof Refused) return showError(error.message)
    if (error instanceof Stopped) return showStopped(error, job, run)
    logFailure('mail.actions', error)
    showError('Your mail did not change. Try again.')
}

/** The actions on the state rows that threads have in the view `view`. */
export function useThreadActions(view: ViewFolder) {
    const { states } = useMailCollections()
    const { list: boxes } = useMailboxes()
    const connection = useDb()?.connection

    const { mutate } = useMutation({
        mutationFn: async (job: Job) => {
            if (!connection) throw new Error('no connection')
            const progress = progressToast(job.verb)
            const { mustWait, start, end } = useMailActionStore.getState()
            const writer = {
                states,
                connection,
                runs: { mustWait, start, end },
                progress: progress.show,
            }
            try {
                return [...(job.earlier ?? []), ...(await changeStates(writer, job))]
            } finally {
                progress.end()
            }
        },
        onSuccess: (changes: RowChange[], job: Job) => {
            if (!job.done) return
            // A thread with sent messages only has nothing to archive from All Mail, and the press must not be silent
            if (changes.length === 0) return showNotice('Nothing to move')
            showUndo(job, changes, mutate)
        },
        onError: (error: Error, job: Job) => showFailure(error, job, mutate),
    })

    // `onDone` runs only while the screen of the press is there
    const run = (job: Job, onDone?: () => void) => {
        if (canRun(job.threads, false)) mutate(job, { onSuccess: onDone })
    }

    return {
        moveThreads: (threads: string[], special: SpecialFolder, onDone?: () => void) =>
            run(
                {
                    threads,
                    plan: rows => moveChanges(rows, view, special, boxes),
                    verb: 'Moving',
                    done: DONE[special],
                },
                onDone
            ),
        setSeen: (threads: string[], seen: boolean, onDone?: () => void) =>
            run(
                { threads, plan: rows => seenChanges(rows, view, seen, boxes), verb: 'Changing' },
                onDone
            ),
        setStar: (threads: string[], on: boolean, onDone?: () => void) =>
            run(
                { threads, plan: rows => starChanges(rows, view, on, boxes), verb: 'Changing' },
                onDone
            ),
    }
}

export type ThreadActions = ReturnType<typeof useThreadActions>
