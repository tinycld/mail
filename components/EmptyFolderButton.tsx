import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { useFolderCounts } from '../hooks/use-folder-counts'
import { useMailboxes } from '../hooks/use-mailboxes'
import { useWritableMailboxes } from '../hooks/use-writable-mailboxes'
import type { ThreadListView } from '../lib/thread-view'
import { useMailDeleteStore } from '../stores/mail-delete-store'

const LABELS = { trash: 'Empty Trash', junk: 'Empty Spam' }

/** The folder that the view can empty, and the count of its messages. Null when there is nothing to offer. */
function useEmptyable(view: ThreadListView | null) {
    const { list } = useMailboxes()
    const counts = useFolderCounts(list)
    const ids = view?.mailboxes ?? []
    const writable = useWritableMailboxes(ids)
    const folder = view?.folder
    if (folder !== 'trash' && folder !== 'junk') return null
    const [mailbox, ...others] = ids
    if (mailbox === undefined || others.length > 0 || !writable.has(mailbox)) return null
    const count = counts.get(list.find(box => box.id === mailbox)?.folders[folder] ?? '')
    return count ? { mailbox, folder, count } : null
}

export function EmptyFolderButton({ view }: { view: ThreadListView | null }) {
    const emptyable = useEmptyable(view)
    const ask = useMailDeleteStore(s => s.ask)
    if (!emptyable) return null
    return (
        <Button variant="outline" size="sm" onPress={() => ask({ kind: 'empty', ...emptyable })}>
            <ButtonText>{LABELS[emptyable.folder]}</ButtonText>
        </Button>
    )
}
