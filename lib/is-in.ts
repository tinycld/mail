// The server takes at most 100 values in a list, so a condition with more ids has one list for each part

import { inArray, or } from '@tanstack/db'
import { MOST_IN_LIST } from './list-scope'

/** True when `field` is one of `ids`. A list of no id still names one, so that a query with it reads no row. */
export function isIn(field: Parameters<typeof inArray>[0], ids: readonly string[]) {
    const sorted = ids.toSorted()
    const one = inArray(field, sorted.length === 0 ? [''] : sorted.slice(0, MOST_IN_LIST))
    const more = Array.from(
        { length: Math.max(Math.ceil(sorted.length / MOST_IN_LIST) - 1, 0) },
        (_, at) => inArray(field, sorted.slice((at + 1) * MOST_IN_LIST, (at + 2) * MOST_IN_LIST))
    )
    const [two, ...rest] = more
    return two ? or(one, two, ...rest) : one
}
