// The delete of a shared mailbox. One delete of the mailbox row takes all its mail in one transaction, which holds each
// other write for its whole time (25 s for 49,000 messages), and no mail comes in then. So:
//
// 1. `mail.deleteMailbox` hides the mailbox and stops its mail in one short transaction, and marks it in `kv`.
// 2. A job deletes the messages and then the threads in parts, with a pause after each part, and then the mailbox row.
//
// Only the mark lets the job delete: each installed package can start a job of this one, with any payload.
// MAIL IS PRIVATE: no log line, job payload or error here has a text, a subject or an address.
import {
    type AdminDb,
    type Caller,
    can,
    cron,
    hooks,
    jobs,
    kv,
    log,
    newId,
    reject,
    rpc,
    type Tx,
} from 'ferrobase:server'
import { requirePackageWrite } from '@tinycld/core/server/pkgaccess'
import { confirmTextSchema } from '@tinycld/core/shared/lib/confirm-text-schema'
// By the package name: a relative import from server code makes a `shared/` file server only
import { deleteRefusal, MOST_MEMBER_ROWS } from '@tinycld/mail/shared/delete-limits'
import { shownMailboxName } from '@tinycld/mail/shared/mailbox-name'
import { z } from 'zod'
import { logMailboxDeleted } from './audit'
import { isBeingDeleted, MARK, mailboxesInDelete } from './delete-mark'

const JOB = 'mail-mailbox-delete'
const RETRY_JOB = 'mail-mailbox-delete-retry'
/**
 * The most rows of one part. In a database of 49,000 messages on a busy machine, a part of 100 messages holds the only
 * writer for 0.16 s in the median and 0.35 s at the 95th percentile, and the whole delete takes 5 minutes. Parts of 250
 * hold it for 1.3 s at the 95th percentile (`README.md`, "Measures").
 */
const PART = 100
/** A part of large messages is smaller: the database takes at most 256 MiB of changed rows in one transaction. */
const PART_BYTES = 16 * 1024 * 1024
/** The time between two parts, in which deliveries and other writes pass. */
const PAUSE_MS = 250
const ATTEMPTS = 10
/** The most addresses and identities that step 1 takes. The delete of the mailbox row takes any that are left. */
const MOST_ROWS = 1000

const startNext = (mailbox: string, delay = 0) =>
    jobs.enqueue(JOB, { mailbox }, { key: `${JOB}:${mailbox}`, delay })

/** Takes the mailbox from each reader, and its addresses from the mail that comes in. */
async function hide(tx: Tx, mailbox: string) {
    const where = { mailbox: { _eq: mailbox } }
    const members = await tx.find('mailproto/members', {
        where,
        fields: [],
        limit: MOST_MEMBER_ROWS + 1,
    })
    const refusal = deleteRefusal({ memberRows: members.length })
    if (refusal) throw reject('too_many_members', refusal)
    await tx.batch(members.map(({ id }) => ({ delete: 'mailproto/members', id })))

    const identities = await tx.find('mailproto/identities', {
        where,
        fields: [],
        limit: MOST_ROWS,
    })
    await tx.batch(identities.map(({ id }) => ({ delete: 'mailproto/identities', id })))

    // The row of an address stays until the end: its delete clears `delivered_to` of each message that it took, which is
    // 0.7 s for 5,000 messages and refused for 49,000. The new local part frees the old name at once.
    //
    // SECURITY: no mail reaches the new local part, which each mail user can read. It has capital letters, and
    // `mailproto` makes the local part of a recipient lower case before it compares it with the stored one. So never make
    // it lower case. The new id in it keeps the owner of another mailbox from taking the name first, which would stop the
    // delete: a person can read the id of an address and write capital letters. `server/delete-mailbox.test.ts` proves
    // both. It has 61 of the 64 characters of a local part
    const addresses = await tx.find('mailproto/addresses', { where, fields: [], limit: MOST_ROWS })
    await tx.batch(
        addresses.map(({ id }) => ({
            update: 'mailproto/addresses',
            id,
            set: { local_part: `DELETED-${id}-${newId()}` },
        }))
    )
}

// Nothing opens a mailbox in delete again: a member row would give its mail to a reader, and an address would take new
// mail, which the job then deletes. A new row, a changed row and a row that moves to or from the mailbox are refused, and
// so is the delete of an address by a person. An identity needs a member row. No delivery writes the two collections
// (`server/delivery-hooks.test.ts`)
async function refuseInDelete(...mailboxes: readonly (string | null | undefined)[]) {
    for (const mailbox of mailboxes) {
        if (mailbox && (await isBeingDeleted(mailbox))) {
            throw reject('mailbox_deleting', 'This mailbox is being deleted.')
        }
    }
}

hooks.before('mailproto/members', 'create', ({ record }) => refuseInDelete(record.mailbox))
hooks.before('mailproto/members', 'update', ({ record }) => refuseInDelete(record.mailbox))
hooks.before('mailproto/addresses', 'create', ({ record }) => refuseInDelete(record.mailbox))
hooks.before('mailproto/addresses', 'update', ({ record, old }) =>
    refuseInDelete(record.mailbox, old.mailbox)
)
// At the pin a cascade runs no `before` hook. The job has no user, so the delete of the mailbox row, which takes its
// addresses, passes also when a cascade does run it
hooks.before('mailproto/addresses', 'delete', async ({ record, user }) => {
    if (user !== null) await refuseInDelete(record.mailbox)
})

const argsSchema = z.object({ mailbox: z.string().min(1), name: z.string() })

const notAllowed = () => reject('mailbox_not_allowed', 'You cannot delete this mailbox.')

export const deleteMailbox = rpc.define(
    'mail.deleteMailbox',
    async (args: { mailbox: string; name: string }, ctx) => {
        const parsed = argsSchema.safeParse(args)
        if (!parsed.success) throw notAllowed()
        const { mailbox, name } = parsed.data
        // It writes with full authority, so no guard of `guards.ts` runs
        await requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'mail')
        const box = await ctx.admin.db.get('mailproto/mailboxes', mailbox)
        // The delete rule of `mailproto` itself, as for a delete by a client: a manager, a shared mailbox, and a mailbox
        // that the user reads, which is one of which the user is a member (G209)
        if (box === null || !(await can(ctx.user, 'delete', 'mailproto/mailboxes', box))) {
            throw notAllowed()
        }
        const shown = shownMailboxName(box.name)
        if (!confirmTextSchema(shown).safeParse({ confirm: name }).success) {
            throw reject('wrong_name', `Type ${shown} to confirm`, { field: 'confirm' })
        }
        // Full authority: no rule of `mailproto` lets a user remove an owner row or write the address of another mailbox
        await ctx.admin.db.transaction(async tx => {
            // Only a call that ran at the same time as the first finds the mark here: after step 1 no member is left, so
            // a later call gets `mailbox_not_allowed`. Only the daily job starts a failed delete again
            if (!(await isBeingDeleted(mailbox))) {
                await hide(tx, mailbox)
                await kv.set(MARK + mailbox, true)
                await logMailboxDeleted(tx, { id: mailbox, name: shown }, ctx as ActingCall)
            }
            await startNext(mailbox)
        })
        return null
    }
)

interface ActingCall {
    readonly user: Pick<Caller, 'id'>
    readonly session: Pick<Caller['session'], 'kind'>
}

/** The first rows of `part`, at least one, whose messages are at most `PART_BYTES` together. */
function withinBytes<T extends { size: number }>(part: readonly T[]) {
    let bytes = 0
    const end = part.findIndex((message, index) => {
        bytes += message.size
        return index > 0 && bytes > PART_BYTES
    })
    return end === -1 ? part : part.slice(0, end)
}

/** Deletes one part. True when something is left. A part of a failed run is half as large, down to one row. */
async function deletePart(db: AdminDb, mailbox: string, attempt: number) {
    const where = { mailbox: { _eq: mailbox } }
    const limit = Math.max(1, PART >> (attempt - 1))
    // First: they have the subject and the sender of the mail that came in
    const arrivals = await db.find('mail/arrivals', { where, fields: [], limit })
    if (arrivals.length > 0) {
        await db.batch(arrivals.map(({ id }) => ({ delete: 'mail/arrivals', id })))
        return true
    }
    const messages = await db.find('mailproto/messages', { where, fields: ['size'], limit })
    if (messages.length > 0) {
        // Their states, deliveries, files and search rows go with them
        const part = withinBytes(messages)
        await db.batch(part.map(({ id }) => ({ delete: 'mailproto/messages', id })))
        return true
    }
    const threads = await db.find('mailproto/threads', { where, fields: [], limit })
    if (threads.length > 0) {
        await db.batch(threads.map(({ id }) => ({ delete: 'mailproto/threads', id })))
        return true
    }
    // A manager can move an address to another mailbox, which keeps the messages that the address took. The delete of the
    // address row below clears `delivered_to` of each in the same transaction, which then is long, or refused with
    // `write_too_large` from about 22,000 messages of 2 kB. So that is done here in parts
    const addresses = await db.find('mailproto/addresses', {
        where,
        fields: [],
        limit: MOST_ROWS,
    })
    if (addresses.length > 0) {
        const marked = await db.find('mailproto/messages', {
            where: { delivered_to: { _in: addresses.map(({ id }) => id) } },
            fields: ['size'],
            limit,
        })
        if (marked.length > 0) {
            await db.batch(
                withinBytes(marked).map(({ id }) => ({
                    update: 'mailproto/messages',
                    id,
                    set: { delivered_to: null },
                }))
            )
            return true
        }
    }
    return db.transaction(async tx => {
        // A mail that the server took before step 1 can come in at any time: the row goes only with no mail
        const late = await tx.find('mailproto/messages', { where, fields: [], limit: 1 })
        if (late.length > 0) return true
        if (await tx.get('mailproto/mailboxes', mailbox, { fields: [] })) {
            // Its folders and addresses go with it
            await tx.delete('mailproto/mailboxes', mailbox)
        }
        await kv.delete(MARK + mailbox)
        return false
    })
}

const payloadSchema = z.object({ mailbox: z.string().min(1) })

jobs.define<{ mailbox: string }>(
    JOB,
    async ({ payload, job, db }) => {
        const { mailbox } = payloadSchema.parse(payload)
        if (!(await isBeingDeleted(mailbox))) return
        try {
            if (await deletePart(db, mailbox, job.attempt)) await startNext(mailbox, PAUSE_MS)
        } catch (error) {
            if (job.attempt >= ATTEMPTS) {
                log.error('mail.delete-mailbox', 'the delete of a mailbox did not end', { mailbox })
            }
            throw error
        }
    },
    // One part at a time, of all deletes: a write transaction is not longer with two deletes than with one. Their runs
    // take turns in the pauses, so the writer has less time between the parts
    { attempts: ATTEMPTS, concurrency: 1 }
)

// Starts again each delete that did not end
jobs.define(RETRY_JOB, async () => {
    for (const mailbox of await mailboxesInDelete()) await startNext(mailbox)
})

cron.schedule(RETRY_JOB, '10 4 * * *', RETRY_JOB)
