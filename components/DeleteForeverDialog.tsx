import { useDb, useServerFetch } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd, logFailure, logSessionEnd } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { movedText } from '../lib/action-texts'
import { progressToast, showError, showNotice } from '../lib/action-toasts'
import { deleteMessages, emptyFolder, LostMailbox } from '../lib/delete-forever'
import { serverNow } from '../lib/server-now'
import { type PendingDelete, useMailDeleteStore } from '../stores/mail-delete-store'

const FOLDER_NAMES = { trash: 'Trash', junk: 'Spam' }

const messages = (n: number) => (n === 1 ? '1 message' : `${n.toLocaleString('en-US')} messages`)

function textsOf(pending: PendingDelete) {
    if (pending.kind === 'messages') {
        const count = messages(pending.messages.length)
        return {
            title: 'Delete forever',
            message: `Delete ${count} forever? You cannot get them back.`,
            confirmLabel: 'Delete forever',
        }
    }
    const name = FOLDER_NAMES[pending.folder]
    return {
        title: `Empty ${name}`,
        // The server takes each message of the folder, also one that comes in during the run: the count is not a bound
        message: `Delete all messages in ${name} forever? There ${pending.count === 1 ? 'is' : 'are'} ${messages(pending.count)} now. You cannot get them back.`,
        confirmLabel: `Empty ${name}`,
    }
}

/** Asks with the count, then deletes. The dialog closes at once, and a long delete tells its progress in a message. */
export function DeleteForeverDialog() {
    const pending = useMailDeleteStore(s => s.pending)
    const close = useMailDeleteStore(s => s.close)
    const take = useMailDeleteStore(s => s.take)
    const serverFetch = useServerFetch()
    const db = useDb()
    const remove = useMutation({
        mutationFn: async (job: PendingDelete) => {
            if (!db) throw new Error('no connection')
            const progress = progressToast('Deleting')
            const total = job.kind === 'empty' ? job.count : job.messages.length
            // Mail that came in after the question is in the count of the parts
            // The parts go on for a moment after a sign-out, and the message would be on the screen of the next person
            const show = (done: number) => {
                if (!db.isClosed) progress.show(done, Math.max(done, total))
            }
            try {
                if (job.kind === 'empty') {
                    await emptyFolder(serverFetch, job.mailbox, job.folder, show)
                    return { moved: 0 }
                }
                const now = serverNow(db.connection)
                return await deleteMessages(serverFetch, now, job.messages, show)
            } finally {
                progress.end()
            }
        },
        onSuccess: ({ moved }, job) => {
            if (moved > 0) showNotice(movedText(moved))
            if (job.kind === 'messages') job.onDone?.()
        },
        onError: error => {
            // Another person can be on the screen now: core asks for this return first
            if (isSessionEnd(error)) return logSessionEnd('mail.delete', error)
            logFailure('mail.delete', error)
            const text = 'Not all messages were deleted. Try again.'
            showError(error instanceof LostMailbox ? error.message : text)
        },
    })
    if (!pending) return null
    return (
        <ConfirmDialog
            isOpen
            onClose={close}
            onConfirm={() => {
                const job = take()
                if (job) remove.mutate(job)
            }}
            {...textsOf(pending)}
            isDestructive
        />
    )
}
