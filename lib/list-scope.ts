// What the server reads for a view of the list of threads

import type { SpecialFolder, ThreadListView } from './thread-view'

// Starred and All Mail have the members of the views of IMAP
const NOT_IN_ALL: SpecialFolder[] = ['junk', 'trash', 'drafts']

/** The server takes at most 100 values in a list. A view reads no more mailboxes than this. */
export const MOST_IN_LIST = 100

interface ScopedMailbox {
    id: string
    folders: Partial<Record<SpecialFolder, string>>
}

/** No folder and no mailbox has the empty id, so a list with no id reads no row. */
const listOf = (ids: (string | undefined)[]) => {
    const known = ids.filter(id => id !== undefined)
    return known.length === 0 ? [''] : known
}

const inParts = (ids: string[]) =>
    Array.from({ length: Math.ceil(ids.length / MOST_IN_LIST) }, (_, part) =>
        ids.slice(part * MOST_IN_LIST, (part + 1) * MOST_IN_LIST)
    )

/** The folders or the mailboxes that a view reads, and the folders that it leaves out, in lists of at most 100. */
export function scopeOf({ folder, mailboxes }: ThreadListView, list: ScopedMailbox[]) {
    const ids = mailboxes.slice(0, MOST_IN_LIST)
    const isCut = mailboxes.length > MOST_IN_LIST
    const shown = list.filter(box => ids.includes(box.id))
    const foldersOf = (kind: SpecialFolder) => shown.map(box => box.folders[kind])
    if (folder !== 'starred' && folder !== 'all') {
        return { isCut, folders: listOf(foldersOf(folder)), mailboxes: null, except: [] }
    }
    return {
        isCut,
        folders: null,
        mailboxes: listOf(ids),
        except: inParts(listOf(NOT_IN_ALL.flatMap(foldersOf))),
    }
}
