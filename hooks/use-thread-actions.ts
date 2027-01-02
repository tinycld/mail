import { useDb } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd, logFailure, logSessionEnd } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useEffect } from 'react'
import {
    canRun,
    type Job,
    keptForNextDb,
    oneOfEach,
    showDone,
    showFailure,
    takeKept,
} from '../lib/action-failure'
import { progressToast, showError } from '../lib/action-toasts'
import { changeStates, holdStates } from '../lib/change-states'
import {
    moveChanges,
    type RowChange,
    type StateRow,
    seenChanges,
    starChanges,
} from '../lib/rows-to-change'
import type { SpecialFolder, ViewFolder } from '../lib/thread-view'
import { writeStates } from '../lib/write-states'
import { useMailActionStore } from '../stores/mail-action-store'
import { useMailDeleteStore } from '../stores/mail-delete-store'
import { useMailCollections } from './use-mail-collections'
import { useMailboxes } from './use-mailboxes'

const DONE: Record<SpecialFolder, string> = {
    inbox: 'Moved to inbox',
    archive: 'Archived',
    junk: 'Reported as spam',
    trash: 'Moved to trash',
    sent: 'Moved',
    drafts: 'Moved',
}

interface EraseJob {
    threads: string[]
    folder: 'trash' | 'junk'
    onDone?: () => void
}

/**
 * The actions on the state rows that threads have in the view `view`. `decide` gives, for one action, the view by the rows
 * that it reads (`lib/page-view.ts`).
 */
export function useThreadActions(
    view: ViewFolder,
    decide?: () => (rows: StateRow[]) => ViewFolder
) {
    const { states } = useMailCollections()
    const { list: boxes } = useMailboxes()
    const db = useDb()

    const { mutate } = useMutation({
        mutationFn: async (job: Job) => {
            if (!db) throw new Error('no connection')
            const progress = progressToast(job.verb)
            const { mustWait, start, end } = useMailActionStore.getState()
            const writer = {
                states,
                connection: db.connection,
                runs: { mustWait, start, end },
                progress: progress.show,
                write: writeStates,
            }
            try {
                return await keptForNextDb(db, job, async () => {
                    const changed = await changeStates(writer, job)
                    return oneOfEach([...(job.earlier ?? []), ...(job.maybe ?? []), ...changed])
                })
            } finally {
                progress.end()
            }
        },
        onSuccess: (changes: RowChange[], job: Job) => showDone(job, changes, mutate),
        onError: (error: Error, job: Job) => showFailure(error, job, mutate),
    })

    // The connection of an action closed and a new one came
    const kept = useMailActionStore(s => s.kept)
    useEffect(() => {
        if (kept.length > 0 && db && !db.isClosed) takeKept(db.userId, mutate)
    }, [kept, db, mutate])

    // `onDone` runs only while the screen of the press is there
    const run = (job: Job, onDone?: () => void) => {
        if (canRun(job.threads, false)) mutate(job, { onSuccess: onDone })
    }

    // One for each action: it keeps its view over its parts and its retry
    const viewOfAction = () => decide?.() ?? (() => view)

    const ask = useMailDeleteStore(s => s.ask)
    // Reads the messages of the threads in the shown folder, and asks with their count
    const { mutate: askErase } = useMutation({
        mutationFn: async ({ threads, folder, onDone }: EraseJob) => {
            const held = await holdStates(states, threads)
            try {
                const messages = held.rows
                    .filter(row => boxes.some(box => box.folders[folder] === row.folder))
                    .flatMap(({ message, folder: at }) =>
                        message ? [{ id: message, folder: at }] : []
                    )
                // Not after a sign-out: the next person must not get the question
                if (messages.length > 0 && !db?.isClosed) {
                    ask({ kind: 'messages', messages, onDone })
                }
            } finally {
                await held.release()
            }
        },
        onError: error => {
            if (isSessionEnd(error)) return logSessionEnd('mail.delete', error)
            logFailure('mail.delete', error)
            showError('The messages could not be read. Nothing was deleted.')
        },
    })

    return {
        eraseThreads: (threads: string[], onDone?: () => void) => {
            const folder = viewOfAction()([])
            if (folder === 'trash' || folder === 'junk') askErase({ threads, folder, onDone })
        },
        moveThreads: (threads: string[], special: SpecialFolder, onDone?: () => void) => {
            const viewOf = viewOfAction()
            run(
                {
                    threads,
                    plan: rows => moveChanges(rows, viewOf(rows), special, boxes),
                    verb: 'Moving',
                    done: DONE[special],
                },
                onDone
            )
        },
        setSeen: (threads: string[], seen: boolean, onDone?: () => void) => {
            const viewOf = viewOfAction()
            const plan = (rows: StateRow[]) => seenChanges(rows, viewOf(rows), seen, boxes)
            run({ threads, plan, verb: 'Changing' }, onDone)
        },
        setStar: (threads: string[], on: boolean, onDone?: () => void) => {
            const viewOf = viewOfAction()
            const plan = (rows: StateRow[]) => starChanges(rows, viewOf(rows), on, boxes)
            run({ threads, plan, verb: 'Changing' }, onDone)
        },
    }
}

export type ThreadActions = ReturnType<typeof useThreadActions>
