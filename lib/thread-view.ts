// What the address of the list page says, and the view that it gives.

export type SpecialFolder = 'inbox' | 'sent' | 'drafts' | 'archive' | 'junk' | 'trash'

export type ViewFolder = SpecialFolder | 'starred' | 'all'

export interface ThreadListView {
    mailboxes: string[]
    folder: ViewFolder
    isUnreadOnly: boolean
}

export interface MailView extends ThreadListView {
    isAllInboxes: boolean
    /** The address had a mailbox that the person does not read. */
    isGone: boolean
}

export interface MailParams {
    mailbox?: string
    folder?: string
    unread?: string
}

/** The mailboxes that the person reads: `own` is the own personal one. */
export interface KnownMailboxes {
    own: string | null
    all: string[]
}

export const ALL_INBOXES = 'all-inboxes'

// `spam` in the address, as the screen calls it. The store calls it `junk`
const FOLDER_OF: Record<string, ViewFolder> = {
    inbox: 'inbox',
    starred: 'starred',
    sent: 'sent',
    drafts: 'drafts',
    all: 'all',
    spam: 'junk',
    trash: 'trash',
    archive: 'archive',
}

const SEGMENT_OF: Record<ViewFolder, string> = {
    inbox: 'inbox',
    starred: 'starred',
    sent: 'sent',
    drafts: 'drafts',
    all: 'all',
    junk: 'spam',
    trash: 'trash',
    archive: 'archive',
}

export const segmentOf = (folder: ViewFolder) => SEGMENT_OF[folder]

/** The folder that a page of a thread acts on. With none in the address, as from a link, that is All Mail. */
export const folderFrom = (segment: string | undefined): ViewFolder =>
    FOLDER_OF[segment ?? 'all'] ?? 'all'

/** The parameters of the address of a folder of a mailbox. */
export const viewParams = (mailbox: string, folder: ViewFolder): MailParams => ({
    mailbox,
    folder: SEGMENT_OF[folder],
})

/** Null when the person reads no mailbox. With two mailboxes or more, the page with no parameter is All Inboxes. */
export function viewFromParams(params: MailParams, { own, all }: KnownMailboxes): MailView | null {
    const fallback = own ?? all[0]
    if (fallback === undefined) return null
    const isUnreadOnly = params.unread === '1'
    const isNoPlace = !params.mailbox && !params.folder
    const isGone = Boolean(params.mailbox) && !all.includes(params.mailbox ?? '')
    if (params.folder === ALL_INBOXES || (isNoPlace && all.length > 1)) {
        return { mailboxes: all, folder: 'inbox', isUnreadOnly, isAllInboxes: true, isGone }
    }
    const mailbox = params.mailbox && !isGone ? params.mailbox : fallback
    const folder = FOLDER_OF[params.folder ?? 'inbox'] ?? 'inbox'
    return { mailboxes: [mailbox], folder, isUnreadOnly, isAllInboxes: false, isGone }
}
