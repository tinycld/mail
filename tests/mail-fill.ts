// Many messages in one mailbox, and what stays of them after a delete. By SMTP a few thousand mails take too long, and no
// user can write a message, so the rows go straight into the database file. Only Vitest loads this file.
import type { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'

/**
 * `count` read messages in `mailbox`, two in each thread, each with its state, and the summary of each thread.
 * `deliveredTo` is the address that took them.
 */
export function fillMailbox(
    database: DatabaseSync,
    mailbox: string,
    count: number,
    deliveredTo: string | null = null
) {
    const folder = newId()
    database.exec('BEGIN IMMEDIATE')
    database
        .prepare(
            'INSERT INTO mailproto_folders (id, mailbox, name, _version, _seq) VALUES (?, ?, ?, 1, 0)'
        )
        .run(folder, mailbox, `Filled ${folder}`)
    const thread = database.prepare(
        'INSERT INTO mailproto_threads (id, mailbox, message_count, _version, _seq) VALUES (?, ?, 2, 1, 0)'
    )
    const summary = database.prepare(
        'INSERT INTO mailproto_thread_states (id, thread, mailbox, total, _version, _seq) VALUES (?, ?, ?, 2, 1, 0)'
    )
    const message = database.prepare(
        `INSERT INTO mailproto_messages (id, mailbox, thread, raw, size, direction, subject, body_text,
            delivered_to, received_at, _version, _seq)
        VALUES (?, ?, ?, ?, 100, 'in', 'Filled', 'filled', ?, ?, 1, 0)`
    )
    const state = database.prepare(
        `INSERT INTO mailproto_states (id, message, mailbox, thread, folder, seen, received_at, _version, _seq)
        VALUES (?, ?, ?, ?, ?, 1, ?, 1, 0)`
    )
    let threadId = ''
    for (let index = 0; index < count; index++) {
        if (index % 2 === 0) {
            threadId = newId()
            thread.run(threadId, mailbox)
            summary.run(newId(), threadId, mailbox)
        }
        const id = newId()
        // A raw file that is not there: a delete of the row has no file to free
        message.run(id, mailbox, threadId, newId(), deliveredTo, Date.now())
        state.run(newId(), id, mailbox, threadId, folder, Date.now())
    }
    database.exec('COMMIT')
}

const OF_MAILBOX = [
    'mailproto_members',
    'mailproto_addresses',
    'mailproto_identities',
    'mailproto_folders',
    'mailproto_threads',
    'mailproto_thread_states',
    'mailproto_messages',
    'mailproto_states',
    'mailproto_deliveries',
    'mail_arrivals',
] as const

const one = (database: DatabaseSync, sql: string, ...values: string[]) =>
    Number(database.prepare(sql).get(...values)?.n)

/** The rows of `mailbox` in each table that can have one. The names are constants of this file. */
export function rowsOfMailbox(database: DatabaseSync, mailbox: string) {
    const rows: Record<string, number> = {
        mailproto_mailboxes: one(
            database,
            'SELECT count(*) AS n FROM mailproto_mailboxes WHERE id = ?',
            mailbox
        ),
    }
    for (const table of OF_MAILBOX) {
        rows[table] = one(database, `SELECT count(*) AS n FROM ${table} WHERE mailbox = ?`, mailbox)
    }
    return rows
}

export const nothingOfMailbox = Object.fromEntries(
    ['mailproto_mailboxes', ...OF_MAILBOX].map(table => [table, 0])
)

/** What the whole database holds of files and of search rows. */
export const filesAndSearchRows = (database: DatabaseSync) => ({
    files: one(database, 'SELECT count(*) AS n FROM _files'),
    fileRefs: one(database, 'SELECT count(*) AS n FROM _file_refs'),
    searchRows: one(database, 'SELECT count(*) AS n FROM "_mailproto_messages:fts_docsize"'),
})
