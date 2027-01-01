// Why an action is too large for one write, as the text for the person

import { MOST_STATES_IN_A_WRITE } from '../shared/write-limits'

const most = MOST_STATES_IN_A_WRITE.toLocaleString('en-US')

/** Null when one write can hold the changes. `threads` is the number of threads of the action. */
export function writeRefusal(changes: readonly { thread: string }[], threads: number) {
    if (changes.length <= MOST_STATES_IN_A_WRITE) return null
    if (threads === 1) {
        return `Nothing changed. This conversation has more than ${most} messages, which is too many to change.`
    }
    const sizes = new Map<string, number>()
    for (const { thread } of changes) sizes.set(thread, (sizes.get(thread) ?? 0) + 1)
    if ([...sizes.values()].some(size => size > MOST_STATES_IN_A_WRITE)) {
        return `Nothing changed. A selected conversation has more than ${most} messages, which is too many to change. Take it out of the selection.`
    }
    return `Nothing changed. One step changes at most ${most} messages. Select fewer conversations.`
}
