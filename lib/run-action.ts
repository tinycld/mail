import type { ThreadActions } from '../hooks/use-thread-actions'
import type { ActionId } from './thread-action-list'

export function runAction(
    actions: ThreadActions,
    id: ActionId,
    threads: string[],
    onDone?: () => void
) {
    const { moveThreads, setSeen, setStar, eraseThreads } = actions
    const run: Record<ActionId, () => void> = {
        archive: () => moveThreads(threads, 'archive', onDone),
        junk: () => moveThreads(threads, 'junk', onDone),
        notJunk: () => moveThreads(threads, 'inbox', onDone),
        trash: () => moveThreads(threads, 'trash', onDone),
        inbox: () => moveThreads(threads, 'inbox', onDone),
        erase: () => eraseThreads(threads, onDone),
        read: () => setSeen(threads, true, onDone),
        unread: () => setSeen(threads, false, onDone),
        star: () => setStar(threads, true, onDone),
        unstar: () => setStar(threads, false, onDone),
    }
    run[id]()
}
