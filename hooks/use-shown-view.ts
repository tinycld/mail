import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { type MailParams, viewFromParams } from '../lib/thread-view'
import type { useMailboxes } from './use-mailboxes'

/** The view of the list that the address shows, or null on another page. */
export function useShownView({ own, list }: ReturnType<typeof useMailboxes>) {
    const { pathname, params } = useUrl<Record<keyof MailParams, string>>()
    const home = packageHref('mail') as string
    if (pathname !== home && pathname !== `${home}/`) return null
    return viewFromParams(params, { own, all: list.map(box => box.id) })
}
