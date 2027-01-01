import { useEffect } from 'react'
import { MOST_IN_LIST } from '../lib/list-scope'
import { openList } from '../lib/mail-href'
import { type MailParams, type MailView, type ViewFolder, viewFromParams } from '../lib/thread-view'
import { useMailNoticeStore } from '../stores/mail-notice-store'
import { useMailboxes } from './use-mailboxes'

const TITLES: Record<ViewFolder, string> = {
    inbox: 'Inbox',
    starred: 'Starred',
    sent: 'Sent',
    drafts: 'Drafts',
    all: 'All Mail',
    junk: 'Spam',
    trash: 'Trash',
    archive: 'Archive',
}

const titleOf = (view: MailView | null) => {
    if (!view) return 'Mail'
    return view.isAllInboxes ? 'All Inboxes' : TITLES[view.folder]
}

/** What the person must know about the view, or null. */
const noticeOf = (view: MailView | null, isMailboxLost: boolean) => {
    if (view?.isGone || isMailboxLost) return 'That mailbox is not there any more.'
    if (view && view.mailboxes.length > MOST_IN_LIST) {
        return `This list has only ${MOST_IN_LIST} of your mailboxes.`
    }
    return null
}

/** What the list page shows for its address. */
export function useMailPage(params: MailParams) {
    const mailboxes = useMailboxes()
    const { own, list, isReady, isError, retry } = mailboxes
    const view = isReady ? viewFromParams(params, { own, all: list.map(box => box.id) }) : null
    const title = titleOf(view)
    const labels = new Map(list.map(box => [box.id, box.label]))
    const shown = view && !view.isAllInboxes ? view.mailboxes[0] : undefined

    // The address of a lost mailbox changes to the one of the view that shows
    const lost = view?.isGone ? params.mailbox : undefined
    const { folder, unread } = params
    const isMailboxLost = useMailNoticeStore(s => s.isMailboxLost)
    const setMailboxLost = useMailNoticeStore(s => s.setMailboxLost)
    useEffect(() => {
        if (!lost) return
        openList({ folder, unread }, 'replace')
        // After the call, which forgets what was said before
        setMailboxLost(true)
    }, [lost, folder, unread, setMailboxLost])

    return {
        notice: noticeOf(view, isMailboxLost),
        view,
        isReady,
        isError,
        retry,
        title,
        leaf: view ? title : undefined,
        mailboxName: list.length > 1 && shown ? (labels.get(shown) ?? null) : null,
        mailboxOf: (id: string) => (view?.isAllInboxes ? (labels.get(id) ?? null) : null),
        emptyText: view?.isUnreadOnly ? 'No unread mail' : `No mail in ${title}`,
        unread:
            view && view.folder !== 'drafts'
                ? {
                      isOn: view.isUnreadOnly,
                      toggle: () =>
                          openList({ ...params, unread: view.isUnreadOnly ? undefined : '1' }),
                  }
                : null,
    }
}
