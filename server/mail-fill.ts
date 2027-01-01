// Many messages in one mailbox, and what stays of them after a delete. The rows go straight into the database file: 10,000
// messages by SMTP take minutes, and the tests are about the delete of many rows, not about their arrival. Only the server
// tests of the delete of a mailbox load this file, so no spec can take it.
import { newId } from '@ferrobase/client'

type Value = string | number | null

/** What this file uses of a database of `node:sqlite`, whose types server code does not have. */
interface Database {
    exec(sql: string): void
    prepare(sql: string): {
        run(...values: Value[]): unknown
        get(...values: Value[]): Record<string, unknown> | undefined
    }
}

/**
 * `count` read messages in `mailbox`, two in each thread, each with its state, and the summary of each thread.
 * `deliveredTo` is the address that took them.
 */
export function fillMailbox(
    database: Database,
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

const one = (database: Database, sql: string, ...values: string[]) =>
    Number(database.prepare(sql).get(...values)?.n)

/** The rows of `mailbox` in each table that can have one. The names are constants of this file. */
export function rowsOfMailbox(database: Database, mailbox: string) {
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
export const filesAndSearchRows = (database: Database) => ({
    files: one(database, 'SELECT count(*) AS n FROM _files'),
    fileRefs: one(database, 'SELECT count(*) AS n FROM _file_refs'),
    searchRows: one(database, 'SELECT count(*) AS n FROM "_mailproto_messages:fts_docsize"'),
})
