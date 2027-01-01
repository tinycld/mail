// The write of one part of an action: one request, which stores all rows or none

import { atomic, performMutations } from '@tinycld/core/client/lib/mutations'
import type { States } from './change-states'
import type { RowChange } from './rows-to-change'

/** One update for the rows that get the same values: one for each row is slow for many rows. */
export async function writeStates(states: States, changes: RowChange[]) {
    const alike = new Map<string, RowChange[]>()
    for (const change of changes) {
        const key = JSON.stringify(change.set)
        const group = alike.get(key)
        if (group) group.push(change)
        else alike.set(key, [change])
    }
    await performMutations(function* () {
        yield atomic(() => {
            for (const group of alike.values()) {
                const set = group[0].set
                states.update(
                    group.map(change => change.id),
                    drafts => {
                        for (const draft of drafts) Object.assign(draft, set)
                    }
                )
            }
        })
    })
}
