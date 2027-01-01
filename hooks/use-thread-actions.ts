import { useAuth } from '@tinycld/core/client/lib/auth'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useEffect } from 'react'
import { canRun, type Job, oneOfEach, showFailure, showUndo, takeKept } from '../lib/action-failure'
import { progressToast, showNotice } from '../lib/action-toasts'
import { changeStates, Stopped } from '../lib/change-states'
import { moveChanges, type RowChange, seenChanges, starChanges } from '../lib/rows-to-change'
import type { SpecialFolder, ViewFolder } from '../lib/thread-view'
import { writeStates } from '../lib/write-states'
import { keptStopped, useMailActionStore } from '../stores/mail-action-store'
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

/** The actions on the state rows that threads have in the view `view`. */
export function useThreadActions(view: ViewFolder) {
    const { states } = useMailCollections()
    const { list: boxes } = useMailboxes()
    const { user } = useAuth()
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
                const changed = await changeStates(writer, job)
                return oneOfEach([...(job.earlier ?? []), ...(job.maybe ?? []), ...changed])
            } catch (error) {
                // Core replaces each error of a closed `Db` with "the session ended". What changed is kept first
                if (db.isClosed && error instanceof Stopped) {
                    keptStopped({ userId: user.id, job, stopped: error })
                }
                throw error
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

    // The connection of a stopped action closed and a new one came, for the same person
    const kept = useMailActionStore(s => s.kept)
    useEffect(() => {
        if (kept && db && !db.isClosed) takeKept(user.id, mutate)
    }, [kept, db, user.id, mutate])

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
