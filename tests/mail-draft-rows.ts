// Drafts, written straight into the database of the test server. No function of our binary writes a draft: `mailproto`
// has no IMAP and no submission, SMTP gives only mail that came in, a write of a `messages` row is the server's own, and
// the test route of `mailproto` needs a build with `test-support`, which our binary is not. Each draft is a copy of the one draft of the seed of `mailproto`, with its own id, mailbox, texts, author and time.
// The rows go in before any client reads them. `test-server` has no option for its data directory: it makes one below
// its temporary directory, which is one that this file gives it
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { E2E_MAIL_SERVER } from './mail-server'

const TEMP = join(tmpdir(), `tinycld-mail-drafts-${process.pid}`)
mkdirSync(TEMP, { recursive: true })
// At the end of the process, which is after the stop of the server of the worker
process.once('exit', () => rmSync(TEMP, { recursive: true, force: true }))

/** For `test.use` of the spec: `mailproto` is active, and no mail comes by SMTP. */
export const E2E_DRAFTS_SERVER = {
    serverSettings: E2E_MAIL_SERVER.serverSettings,
    serverEnv: { ...E2E_MAIL_SERVER.serverEnv, TMPDIR: TEMP },
}

type Row = Record<string, SQLInputValue>

function openDb() {
    const path = readdirSync(TEMP)
        .map(name => join(TEMP, name, 'db/data.sqlite'))
        .find(file => existsSync(file))
    if (!path) throw new Error('the test server has no database')
    const db = new DatabaseSync(path)
    // The server writes too
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON')
    return db
}

/** The names of tables and columns come from the schema of the database, and each value is bound. */
function insert(db: DatabaseSync, table: string, { _doc, ...row }: Row) {
    // `_doc` is the key of the search index, which the database gives
    const columns = Object.keys(row)
    db.prepare(
        `INSERT INTO "${table}" (${columns.map(c => `"${c}"`).join(',')}) VALUES (${columns.map(() => '?').join(',')})`
    ).run(...columns.map(column => row[column] ?? null))
}

const newId = () => `01${randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase()}`

/** A record has a file of its own. The bytes are the same for each one. */
function ownFile(db: DatabaseSync, raw: Row, record: string) {
    const file = newId()
    insert(db, '_files', { ...raw, id: file })
    insert(db, '_file_refs', { file, collection: 'mailproto/messages', record, field: 'raw' })
    return file
}

export interface Drafts {
    mailbox: string
    /** The id of the user who wrote them. */
    author: string
    subjects: string[]
    /** The number of bytes of the text of each one. */
    textBytes?: number
}

/**
 * Makes `copies` more messages in the thread with this subject, which has one message, as replies of it in the same second.
 * For a spec that needs more messages than SMTP gives in the time of a test. Call it before a client reads the thread.
 */
export function repeatMail(subject: string, copies: number) {
    const db = openDb()
    try {
        // `mailproto` keeps the subject of a thread in lower case
        const thread = db
            .prepare('SELECT id FROM mailproto_threads WHERE subject = ?')
            .get(subject.toLowerCase()) as { id: string } | undefined
        if (!thread) throw new Error(`no thread with the subject ${subject}`)
        const message = db
            .prepare('SELECT * FROM mailproto_messages WHERE thread = ?')
            .get(thread.id) as Row
        const state = db
            .prepare('SELECT * FROM mailproto_states WHERE message = ?')
            .get(message.id ?? null) as Row
        const raw = db.prepare('SELECT * FROM _files WHERE id = ?').get(message.raw ?? null) as Row
        db.exec('BEGIN IMMEDIATE')
        for (let copy = 1; copy <= copies; copy += 1) {
            const id = newId()
            const received_at = Number(state.received_at) + copy
            const changes = { id, message_id: `${id}@example.test`, received_at }
            insert(db, 'mailproto_messages', { ...message, ...changes, raw: ownFile(db, raw, id) })
            insert(db, 'mailproto_states', { ...state, id: newId(), message: id, received_at })
        }
        db.prepare('UPDATE mailproto_threads SET message_count = ? WHERE id = ?').run(
            copies + 1,
            thread.id
        )
        db.exec('COMMIT')
    } finally {
        db.close()
    }
}

/** Stores drafts, oldest first, one second apart. */
export function putDrafts({ mailbox, author, subjects, textBytes = 6 }: Drafts) {
    const db = openDb()
    // Also after a failure: an open write keeps the server from its end
    try {
        copyDrafts(db, { mailbox, author, subjects, textBytes })
    } finally {
        db.close()
    }
}

function copyDrafts(db: DatabaseSync, { mailbox, author, subjects, textBytes = 6 }: Drafts) {
    const draft = db.prepare("SELECT * FROM mailproto_messages WHERE direction = 'draft'").get() as
        | Row
        | undefined
    if (!draft) throw new Error('the seed of mailproto made no draft')
    const state = db
        .prepare('SELECT * FROM mailproto_states WHERE message = ?')
        .get(draft.id ?? null) as Row
    const raw = db.prepare('SELECT * FROM _files WHERE id = ?').get(draft.raw ?? null) as Row
    const folder = db
        .prepare("SELECT id FROM mailproto_folders WHERE mailbox = ? AND special = 'drafts'")
        .get(mailbox) as { id: string } | undefined
    if (!folder) throw new Error('the mailbox has no folder of drafts')
    const text = 'word '.repeat(Math.ceil(textBytes / 5)).slice(0, textBytes)
    const first = Date.now() - subjects.length * 1000
    db.exec('BEGIN IMMEDIATE')
    for (const [index, subject] of subjects.entries()) {
        const id = newId()
        const received_at = first + index * 1000
        insert(db, 'mailproto_messages', {
            ...draft,
            id,
            mailbox,
            subject,
            sent_by: author,
            message_id: `${id}@example.test`,
            body_text: text,
            snippet: text.slice(0, 100),
            received_at,
            raw: ownFile(db, raw, id),
        })
        insert(db, 'mailproto_states', {
            ...state,
            id: newId(),
            message: id,
            mailbox,
            folder: folder.id,
            received_at,
        })
    }
    db.exec('COMMIT')
}
