// Long conversations in the inbox, written straight into the database of the test server, as the drafts of
// `mail-draft-rows.ts` are: only the server writes a message, and by SMTP some thousand mails take too long. A person
// has no way to make these rows through the data API, which `insertRows` uses
import { openDb } from './mail-draft-rows'

let made = 0

/** Ids in the order of their making: the parts of an action are in this order, so a spec knows the first one. */
const newId = () =>
    `01${Date.now().toString().padStart(14, '0')}${String(made++).padStart(10, '0')}`

export interface Conversation {
    subject: string
    messages: number
}

/**
 * Read messages in the inbox of `mailbox`. Their times are mixed, so the first page of the list has a message of each
 * conversation. The rows go in before any client reads them.
 */
export function insertConversations(mailbox: string, conversations: Conversation[]) {
    const database = openDb()
    try {
        const folder = database
            .prepare("SELECT id FROM mailproto_folders WHERE mailbox = ? AND special = 'inbox'")
            .get(mailbox) as { id: string }
        const thread = database.prepare(
            `INSERT INTO mailproto_threads (id, mailbox, subject, latest_at, message_count, _version, _seq)
            VALUES (?, ?, ?, ?, ?, 1, 0)`
        )
        const summary = database.prepare(
            `INSERT INTO mailproto_thread_states (id, thread, mailbox, latest_at, total, folders, _version, _seq)
            VALUES (?, ?, ?, ?, ?, 'inbox', 1, 0)`
        )
        const message = database.prepare(
            `INSERT INTO mailproto_messages (id, mailbox, thread, raw, size, direction, subject, body_text,
                received_at, _version, _seq)
            VALUES (?, ?, ?, ?, 100, 'in', ?, 'Hello.', ?, 1, 0)`
        )
        const state = database.prepare(
            `INSERT INTO mailproto_states (id, message, mailbox, thread, folder, seen, received_at, _version, _seq)
            VALUES (?, ?, ?, ?, ?, 1, ?, 1, 0)`
        )
        const now = Date.now()
        database.exec('BEGIN IMMEDIATE')
        for (const [order, { subject, messages }] of conversations.entries()) {
            const threadId = newId()
            thread.run(threadId, mailbox, subject.toLowerCase(), now - order, messages)
            summary.run(newId(), threadId, mailbox, now - order, messages)
            for (let n = 0; n < messages; n++) {
                const id = newId()
                const at = now - n * conversations.length - order
                // A raw file that is not there: nothing here opens a message
                message.run(id, mailbox, threadId, newId(), subject, at)
                state.run(newId(), id, mailbox, threadId, folder.id, at)
            }
        }
        database.exec('COMMIT')
    } finally {
        database.close()
    }
}
