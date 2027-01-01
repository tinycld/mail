import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'
import { useMailNoticeStore } from '../stores/mail-notice-store'
import { useMailPlaceStore } from '../stores/mail-place-store'
import type { MailParams } from './thread-view'

// A choice of the person ends what the last address had to say
const choose = () => useMailNoticeStore.getState().setMailboxLost(false)

export function openList(params: MailParams, action: 'navigate' | 'replace' = 'navigate') {
    choose()
    // A view that the person chooses starts at its top
    useMailPlaceStore.getState().forget()
    const href = { pathname: packageHref('mail'), params } as unknown as Href
    openPage(href, { action })
}

/** `message`: the message of the thread that starts open, as a hit of a search has. */
export function openThread(id: string, message?: string) {
    choose()
    const query = message ? `?message=${message}` : ''
    openPage(`${packageHref('mail')}/${id}${query}` as Href)
}

export function openDraft(id: string) {
    choose()
    openPage(`${packageHref('mail')}/draft/${id}` as Href)
}
