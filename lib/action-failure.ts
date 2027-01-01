// What the person reads after an action that did not end, and what "Undo" and "Try again" of it run

import type { Db } from '@tinycld/core/client/lib/data'
import { isSessionEnd, logFailure, logSessionEnd } from '@tinycld/core/client/lib/errors'
import { MOST_STATES_IN_A_WRITE } from '../shared/write-limits'
import { keepAction, useMailActionStore } from '../stores/mail-action-store'
import { type ActionVerb, partialText } from './action-texts'
import { offerRetry, offerUndo, showError, showNotice, showWait } from './action-toasts'
import { Busy, type Change, Refused, Stopped } from './change-states'
import { type RowChange, undoChanges } from './rows-to-change'

export interface Job extends Change {
    verb: ActionVerb
    /** The title of the message with Undo, for a move. */
    done?: string
    /** What the parts before a "Try again" changed. */
    earlier?: RowChange[]
    /** What they sent with no answer. */
    maybe?: RowChange[]
}

type Run = (job: Job) => void

/** False, with a message, when the action must wait for the large one that runs. */
export function canRun(threads: string[], isLarge: boolean) {
    const mustWait = useMailActionStore.getState().mustWait(threads, isLarge)
    if (mustWait) showWait()
    return !mustWait
}

const threadsOf = (changes: RowChange[]) => [...new Set(changes.map(change => change.thread))]

/** Each row one time: a "Try again" can write a row again that had no answer before. */
export const oneOfEach = (changes: RowChange[]) => [
    ...new Map(changes.map(change => [change.id, change])).values(),
]

const undoJob = (changes: RowChange[]): Job => ({
    threads: threadsOf(changes),
    plan: rows => undoChanges(rows, changes),
    verb: 'Undoing',
})

interface Offer {
    title: string
    changes: RowChange[]
    run: Run
    /** Beside "Try again": Undo takes it away, and stays as long as it does. */
    takeRetry?: () => void
}

function offer({ title, changes, run, takeRetry }: Offer) {
    return offerUndo(
        title,
        () => {
            const undo = undoJob(changes)
            if (!canRun(undo.threads, changes.length > MOST_STATES_IN_A_WRITE)) return false
            takeRetry?.()
            run(undo)
            return true
        },
        takeRetry !== undefined
    )
}

/** The message with Undo for a move that changed something. */
export function showUndo(job: Job, changes: RowChange[], run: Run) {
    if (!job.done || changes.length === 0) return
    offer({ title: job.done, changes, run })
}

/** What changed and what did not, with "Try again" for the rest only. The finished parts can be undone. */
function showStopped(stopped: Stopped, job: Job, run: Run) {
    logFailure('mail.actions', stopped.cause)
    const changed = oneOfEach([...(job.earlier ?? []), ...stopped.written])
    const known = new Set(changed.map(change => change.id))
    // A row that had no answer has the values of the action or not: Undo leaves one that does not. One of before
    // that this run planned again did not have them
    const notRun = new Set(stopped.notRun)
    const before = (job.maybe ?? []).filter(change => !notRun.has(change.id))
    const maybe = oneOfEach([...before, ...stopped.maybe]).filter(change => !known.has(change.id))
    for (const change of maybe) known.add(change.id)
    for (const id of notRun) known.add(id)
    const total = known.size
    let takeUndo: (() => void) | undefined
    const takeRetry = offerRetry(partialText(changed.length, total, maybe.length), () => {
        const rest: Job = { ...job, threads: stopped.rest, earlier: changed, maybe }
        if (!canRun(rest.threads, true)) return false
        takeUndo?.()
        run(rest)
        return true
    })
    const all = [...changed, ...maybe]
    if (!job.done || all.length === 0) return
    takeUndo = offer({ title: job.done, changes: all, run, takeRetry })
}

export function showFailure(error: unknown, job: Job, run: Run) {
    // Another person can be on the screen now: core asks for this return first
    if (isSessionEnd(error)) return logSessionEnd('mail.actions', error)
    if (error instanceof Busy) return showWait()
    if (error instanceof Refused) return showError(error.message)
    if (error instanceof Stopped) return showStopped(error, job, run)
    logFailure('mail.actions', error)
    showError('Your mail did not change. Try again.')
}

/** What the person reads after an action that ended well. */
export function showDone(job: Job, changes: RowChange[], run: Run) {
    if (!job.done) return
    // A thread with sent messages only has nothing to archive from All Mail, and the press must not be silent
    if (changes.length === 0) return showNotice('Nothing to move')
    showUndo(job, changes, run)
}

/**
 * Runs the work of an action. When the connection closed under it, core tells only that the session ended, so the end
 * of the work is kept for the next connection of the same person.
 */
export async function keptForNextDb(
    db: Pick<Db, 'userId' | 'isClosed'>,
    job: Job,
    work: () => Promise<RowChange[]>
) {
    try {
        const changed = await work()
        if (db.isClosed) keepAction({ userId: db.userId, job, changed })
        return changed
    } catch (error) {
        if (db.isClosed) keepAction({ userId: db.userId, job, error })
        throw error
    }
}

/**
 * The messages of the actions that ended after their connection closed, for the person of the connection that came
 * after. Those of another person are dropped. Gives true when it showed one.
 */
export function takeKept(userId: string, run: Run) {
    const { kept } = useMailActionStore.getState()
    if (kept.length === 0) return false
    useMailActionStore.setState({ kept: [] })
    const own = kept.filter(one => one.userId === userId)
    for (const one of own) {
        if ('changed' in one) showDone(one.job, one.changed, run)
        else showFailure(one.error, one.job, run)
    }
    return own.length > 0
}
