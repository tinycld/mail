// Why an action is refused before it writes, as the text for the person. An action of many conversations runs in parts,
// but one conversation is whole in one write

import { MOST_STATES_IN_A_WRITE } from '../shared/write-limits'

const most = MOST_STATES_IN_A_WRITE.toLocaleString('en-US')

/** `threads` is the number of threads of the action. */
export function conversationRefusal(threads: number) {
    if (threads === 1) {
        return `Nothing changed. This conversation has more than ${most} messages, which is too many to change.`
    }
    return `Nothing changed. A selected conversation has more than ${most} messages, which is too many to change. Take it out of the selection.`
}

/** Null when no thread of the changes is over the bound of one write alone. */
export function writeRefusal(changes: readonly { thread: string }[], threads: number) {
    const sizes = new Map<string, number>()
    for (const { thread } of changes) sizes.set(thread, (sizes.get(thread) ?? 0) + 1)
    const isOver = [...sizes.values()].some(size => size > MOST_STATES_IN_A_WRITE)
    return isOver ? conversationRefusal(threads) : null
}
