// The routes of `mailproto` that delete a message for good. The server refuses a reader and a person who is no member.

import { refusalOf, type ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { z } from 'zod'

const FAILED = 'The mail was not deleted.'

type Progress = (done: number) => void

const emptied = z.object({ deleted: z.number(), more: z.boolean() })

/** One call takes at most 100 messages, so a large folder needs many. */
export async function emptyFolder(
    serverFetch: ServerFetch,
    mailbox: string,
    folder: 'trash' | 'junk',
    progress: Progress
) {
    let done = 0
    for (;;) {
        const response = await serverFetch(`/api/mailproto/mailboxes/${mailbox}/empty`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folder }),
        })
        if (!response.ok) throw await refusalOf(response, FAILED)
        const answer = emptied.parse(await response.json())
        done += answer.deleted
        progress(done)
        if (!answer.more) return
        // Else a call after call with no end
        if (answer.deleted === 0) throw new Error(FAILED)
    }
}

export async function deleteMessages(
    serverFetch: ServerFetch,
    ids: readonly string[],
    progress: Progress
) {
    for (const [index, id] of ids.entries()) {
        const response = await serverFetch(`/api/mailproto/messages/${id}`, { method: 'DELETE' })
        // Gone already: another device or member was first
        if (!response.ok && response.status !== 404) throw await refusalOf(response, FAILED)
        progress(index + 1)
    }
}
