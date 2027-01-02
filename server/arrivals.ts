import { cron, hooks, jobs, registries } from 'ferrobase:server'
import { z } from 'zod'
import {
    ARRIVAL_JOB,
    deleteMailboxArrivals,
    deleteOldArrivals,
    deleteOrphanArrivals,
    startArrival,
    writeArrival,
} from './arrival'
import { isBeingDeleted } from './delete-mark'
import { openWindow } from './notify'

registries.provide('mailproto.delivered', input => startArrival(jobs, input))

// Each installed package can start a job of this one, with any payload
const arrivalSchema = z.object({ message: z.string() })

// More tries than the default: a mail whose job fails for good has no rule, no AI label and no notification
jobs.define<{ message: string }>(
    ARRIVAL_JOB,
    ({ payload, db }) => writeArrival(db, arrivalSchema.parse(payload).message, openWindow),
    // A burst of mail cannot then take all places of the jobs of all packages. A small server has only 4 places
    { attempts: 10, concurrency: 2 }
)

// A row has no relation to its mailbox or message (G212, see `schema.ts`), so jobs delete the rows that a delete
// leaves behind. They have a subject and an address
const MAILBOX_JOB = 'mail-arrivals-of-mailbox'
const CLEANUP_JOB = 'mail-arrivals-cleanup'
const KEPT_MS = 30 * 24 * 60 * 60 * 1000
// Half of the 10 s that one run has
const RUN_BUDGET_MS = 5_000

function budget() {
    const end = Date.now() + RUN_BUDGET_MS
    return () => Date.now() >= end
}

// `after` is there when the job goes on where an earlier run stopped
const mailboxSchema = z.object({ mailbox: z.string().min(1), after: z.string().optional() })

hooks.after('mailproto/mailboxes', 'delete', async ({ record }) => {
    await jobs.enqueue(MAILBOX_JOB, { mailbox: record.id }, { key: `${MAILBOX_JOB}:${record.id}` })
})

// A message that is deleted for good takes its row at once. One job waits for each mailbox, also for many messages.
//
// Not an `after` hook: that stores one run for EACH deleted message, and the runs go one after the other, so the delete
// of a large mailbox holds each later `after` hook back for minutes. This `enqueue` is a part of the write.
//
// It does nothing for the job that deletes a mailbox, which deletes these rows itself. The mark of the mailbox says so,
// and not the missing user: the routes of `mailproto` that delete for good give no user too
hooks.before('mailproto/messages', 'delete', async ({ record }) => {
    if (await isBeingDeleted(record.mailbox)) return
    await jobs.enqueue(
        MAILBOX_JOB,
        { mailbox: record.mailbox },
        { key: `${MAILBOX_JOB}:${record.mailbox}` }
    )
})

// One at a time: two runs of one mailbox would delete the same rows, and the second one would fail
jobs.define<{ mailbox: string; after?: string }>(
    MAILBOX_JOB,
    async ({ payload, db }) => {
        const { mailbox, after = '' } = mailboxSchema.parse(payload)
        const next = await deleteMailboxArrivals(db, mailbox, after, budget())
        if (next !== null) {
            await jobs.enqueue(
                MAILBOX_JOB,
                { mailbox, after: next },
                { key: `${MAILBOX_JOB}.next:${mailbox}` }
            )
        }
    },
    { concurrency: 1 }
)

// `after` is there when the old rows are gone, and the search for rows with no message goes on
const cleanupSchema = z.object({ after: z.string().optional() }).nullable()

async function goOn(payload: { after: string } | null) {
    await jobs.enqueue(CLEANUP_JOB, payload, { key: `${CLEANUP_JOB}.next` })
}

// Also the rows of a deleted message, and of a mailbox whose delete ran no `after` hook (the delete of a user)
jobs.define<{ after?: string } | null>(CLEANUP_JOB, async ({ payload, db }) => {
    const isOver = budget()
    const after = cleanupSchema.parse(payload)?.after
    if (after === undefined && (await deleteOldArrivals(db, Date.now() - KEPT_MS, isOver))) {
        return goOn(null)
    }
    const next = await deleteOrphanArrivals(db, after ?? '', isOver)
    if (next !== null) await goOn({ after: next })
})

cron.schedule(CLEANUP_JOB, '40 3 * * *', CLEANUP_JOB)
