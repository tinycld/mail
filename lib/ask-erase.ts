// The question of "Delete forever" for threads

import { isSessionEnd, logFailure, logSessionEnd } from '@tinycld/core/client/lib/errors'

interface Held<Row> {
    rows: Row[]
    release: () => Promise<unknown>
}

interface Question<Row, Message> {
    hold: () => Promise<Held<Row>>
    pick: (rows: Row[]) => Message[]
    isGone: () => boolean
    ask: (messages: Message[]) => void
}

/** Reads the messages of the threads, and asks before their delete when there is one. */
export async function askToErase<Row, Message>({
    hold,
    pick,
    isGone,
    ask,
}: Question<Row, Message>) {
    const held = await hold()
    try {
        const messages = pick(held.rows)
        // Not after a sign-out: the next person must not get the question
        if (messages.length > 0 && !isGone()) ask(messages)
    } finally {
        await held.release()
    }
}

export function tellEraseFailure(error: unknown, show: (text: string) => void) {
    // Another person can be on the screen now: core asks for this return first
    if (isSessionEnd(error)) return logSessionEnd('mail.delete', error)
    logFailure('mail.delete', error)
    show('The messages could not be read. Nothing was deleted.')
}
