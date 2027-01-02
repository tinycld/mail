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

/** One message of a question, with the folder that it was in then. */
export interface Erasable {
    id: string
    folder: string
}

/** Reads of the server, not of rows that the app holds. */
export interface ServerNow {
    /** The folder of each of these messages that the person reads. */
    foldersOf: (ids: string[]) => Promise<ReadonlyMap<string, string>>
    /** False when the person does not read the folder any more: they lost its mailbox. */
    hasFolder: (folder: string) => Promise<boolean>
}

/** The messages of one read, and of the deletes that follow it. */
export const MOST_AT_ONCE = 20

const LOST = 'You do not have this mailbox any more. Not all messages were deleted.'

/** The person lost the mailbox during the delete. The message is the text for the person. */
export class LostMailbox extends Error {
    constructor() {
        super(LOST)
    }
}

async function mustRead(server: ServerNow, folder: string) {
    if (!(await server.hasFolder(folder))) throw new LostMailbox()
}

/**
 * Deletes each message that is still in the folder of the question, and counts those that moved.
 *
 * G243: the route deletes a message in ANY folder. So the folders are read again directly before the deletes of each
 * part. A move between that read and the delete of a message still loses it. Only a condition of the route closes this.
 */
export async function deleteMessages(
    serverFetch: ServerFetch,
    server: ServerNow,
    messages: readonly Erasable[],
    progress: Progress
) {
    let moved = 0
    for (let from = 0; from < messages.length; from += MOST_AT_ONCE) {
        const part = messages.slice(from, from + MOST_AT_ONCE)
        const now = await server.foldersOf(part.map(({ id }) => id))
        for (const [index, { id, folder }] of part.entries()) {
            const found = now.get(id)
            if (found === folder) {
                const path = `/api/mailproto/messages/${id}`
                const response = await serverFetch(path, { method: 'DELETE' })
                if (response.status === 404) await mustRead(server, folder)
                else if (!response.ok) throw await refusalOf(response, FAILED)
            } else if (found === undefined) {
                // Gone already, by another device or member: or the person reads it no more
                await mustRead(server, folder)
            } else {
                moved += 1
            }
            progress(from + index + 1)
        }
    }
    return { moved }
}
