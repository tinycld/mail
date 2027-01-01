import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'
import type { MailParams } from './thread-view'

export function openList(params: MailParams, action: 'navigate' | 'replace' = 'navigate') {
    const href = { pathname: packageHref('mail'), params } as unknown as Href
    openPage(href, { action })
}

export const openThread = (id: string) => openPage(`${packageHref('mail')}/${id}` as Href)

export const openDraft = (id: string) => openPage(`${packageHref('mail')}/draft/${id}` as Href)
