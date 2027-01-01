/**
 * One row for each thread: the first one, so the newest in the shown folder. A state with no thread is that of a draft,
 * and drafts have a list of their own (`use-drafts`), so it is left out.
 */
export function groupByThread<State extends { thread?: string | null }>(states: readonly State[]) {
    const seen = new Set<string>()
    return states.filter((state): state is State & { thread: string } => {
        const { thread } = state
        if (!thread || seen.has(thread)) return false
        seen.add(thread)
        return true
    })
}
