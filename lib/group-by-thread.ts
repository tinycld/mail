/**
 * One row for each thread: the first one, so the newest in the shown folder. It is unread when a loaded state of the
 * view is not seen: the summary of the thread also counts the folders that the view leaves out. A state with no thread
 * is that of a draft, and drafts have a list of their own (`use-drafts`), so it is left out.
 */
export function groupByThread<State extends { thread?: string | null; seen?: boolean }>(
    states: readonly State[]
) {
    const unread = new Set(states.filter(state => state.seen === false).map(state => state.thread))
    const kept = new Set<string>()
    const firsts = states.filter((state): state is State & { thread: string } => {
        const { thread } = state
        if (!thread || kept.has(thread)) return false
        kept.add(thread)
        return true
    })
    return firsts.map(state => ({ ...state, isUnread: unread.has(state.thread) }))
}
