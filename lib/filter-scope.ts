// The mailboxes and the folders that a list of filters reads

import type { SearchForm } from '../shared/search-form'
import { MOST_IN_LIST } from './list-scope'
import type { SpecialFolder } from './thread-view'

interface ScopedMailbox {
    id: string
    folders: Partial<Record<SpecialFolder, string>>
}

/** No folder and no mailbox has the empty id, so a list with no id reads no row. */
const some = (ids: string[]) => (ids.length > 0 ? ids.toSorted() : [''])

/**
 * The chosen mailbox, or each mailbox of `list`, and their folders of the kind `folder`. No more than 100 mailboxes, as a
 * view of the list of threads: the server takes at most 100 values in a list.
 */
export function filterScope(
    list: readonly ScopedMailbox[],
    folder: SearchForm['folder'],
    mailbox?: string
) {
    const ids = mailbox ? [mailbox] : list.map(box => box.id).slice(0, MOST_IN_LIST)
    const kind = folder === 'starred' ? '' : folder
    const folders = list.flatMap(box => {
        const id = kind && ids.includes(box.id) ? box.folders[kind] : undefined
        return id ? [id] : []
    })
    return {
        mailboxes: some(ids),
        folders: some(folders),
        /** True when the list reads not each mailbox. */
        isCut: !mailbox && list.length > MOST_IN_LIST,
    }
}
