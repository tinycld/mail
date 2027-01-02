import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { progressToast, showError } from '../lib/action-toasts'
import { deleteMessages, emptyFolder } from '../lib/delete-forever'
import { type PendingDelete, useMailDeleteStore } from '../stores/mail-delete-store'

const FOLDER_NAMES = { trash: 'Trash', junk: 'Spam' }

const messages = (n: number) => (n === 1 ? '1 message' : `${n.toLocaleString('en-US')} messages`)

function textsOf(pending: PendingDelete) {
    if (pending.kind === 'messages') {
        const count = messages(pending.ids.length)
        return {
            title: 'Delete forever',
            message: `Delete ${count} forever? You cannot get them back.`,
            confirmLabel: 'Delete forever',
        }
    }
    const name = FOLDER_NAMES[pending.folder]
    return {
        title: `Empty ${name}`,
        message: `Delete the ${messages(pending.count)} in ${name} forever? You cannot get them back.`,
        confirmLabel: `Empty ${name}`,
    }
}

/** Asks with the count, then deletes. The dialog closes at once, and a long delete tells its progress in a message. */
export function DeleteForeverDialog() {
    const pending = useMailDeleteStore(s => s.pending)
    const close = useMailDeleteStore(s => s.close)
    const serverFetch = useServerFetch()
    const remove = useMutation({
        mutationFn: async (job: PendingDelete) => {
            const progress = progressToast('Deleting')
            const total = job.kind === 'empty' ? job.count : job.ids.length
            // Mail that came in after the question is in the count of the parts
            const show = (done: number) => progress.show(done, Math.max(done, total))
            try {
                if (job.kind === 'messages') await deleteMessages(serverFetch, job.ids, show)
                else await emptyFolder(serverFetch, job.mailbox, job.folder, show)
            } finally {
                progress.end()
            }
        },
        onSuccess: (_, job) => {
            if (job.kind === 'messages') job.onDone?.()
        },
        onError: error => {
            logFailure('mail.delete', error)
            showError('Not all messages were deleted. Try again.')
        },
    })
    if (!pending) return null
    return (
        <ConfirmDialog
            isOpen
            onClose={close}
            onConfirm={() => {
                close()
                remove.mutate(pending)
            }}
            {...textsOf(pending)}
            isDestructive
        />
    )
}
