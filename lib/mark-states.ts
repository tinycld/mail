// Which writes mark many messages as read

import { FerrobaseError } from '@ferrobase/client'
import { isSessionEnd, isUnreached } from '@tinycld/core/client/lib/errors'
import { MOST_MARKS_IN_A_WRITE } from '../shared/write-limits'

// With no answer, the server can have stored the write, and one of a person who is gone must not go out as the next one
const isRefusal = (error: unknown) =>
    error instanceof FerrobaseError &&
    error.code !== 'unknown_outcome' &&
    !isUnreached(error) &&
    !isSessionEnd(error)

/**
 * Writes the marks in parts, one after the other. The server saves all rows of a write or none, so each mark of a
 * refused write goes alone one time. The first refusal of a mark alone is thrown at the end: one error for all. Any
 * other failure ends the work at once.
 */
export async function markStates(ids: string[], write: (ids: string[]) => Promise<void>) {
    const refused: unknown[] = []
    const attempt = async (part: string[]) => {
        try {
            await write(part)
        } catch (error) {
            if (!isRefusal(error)) throw error
            if (part.length === 1) refused.push(error)
            else for (const id of part) await attempt([id])
        }
    }
    for (let from = 0; from < ids.length; from += MOST_MARKS_IN_A_WRITE) {
        await attempt(ids.slice(from, from + MOST_MARKS_IN_A_WRITE))
    }
    if (refused.length > 0) throw refused[0]
}
