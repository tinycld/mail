import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'
import { useMailNoticeStore } from '../stores/mail-notice-store'
import { useMailPlaceStore } from '../stores/mail-place-store'
import { type MailParams, segmentOf, type ViewFolder } from './thread-view'

// A choice of the person ends what the last address had to say
const choose = () => useMailNoticeStore.getState().setMailboxLost(false)

export function openList(params: MailParams, action: 'navigate' | 'replace' = 'navigate') {
    choose()
    // A view that the person chooses starts at its top
    useMailPlaceStore.getState().forget()
    const href = { pathname: packageHref('mail'), params } as unknown as Href
    openPage(href, { action })
}

/**
 * `from` is the folder of the list: the actions of the page change the messages that the folder has. `message`: the
 * message of the thread that starts open, as a hit of a search has.
 */
export function openThread(id: string, from: ViewFolder, message?: string) {
    choose()
    const linked = message ? `&message=${message}` : ''
    openPage(`${packageHref('mail')}/${id}?in=${segmentOf(from)}${linked}` as Href)
}

export function openDraft(id: string) {
    choose()
    openPage(`${packageHref('mail')}/draft/${id}` as Href)
}
