// The parts of a large action: each is one write. A conversation is whole in one part

import type { RowChange } from './rows-to-change'

export interface WritePart {
    threads: string[]
    /** The ids of the state rows that the action found in these threads at its start. */
    ids: Set<string>
}

/** The parts of at most `most` rows, in the order of the changes. No conversation has more than `most` rows here. */
export function writeParts(changes: RowChange[], most: number): WritePart[] {
    const threads = new Map<string, string[]>()
    for (const { id, thread } of changes) {
        const ids = threads.get(thread)
        if (ids) ids.push(id)
        else threads.set(thread, [id])
    }
    const parts: WritePart[] = []
    for (const [thread, ids] of threads) {
        let part = parts.at(-1)
        if (!part || part.ids.size + ids.length > most) {
            part = { threads: [], ids: new Set() }
            parts.push(part)
        }
        part.threads.push(thread)
        for (const id of ids) part.ids.add(id)
    }
    return parts
}
