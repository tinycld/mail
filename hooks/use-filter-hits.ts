// The mail of filters with no word. No search index reads such a request, so live queries do. With a folder, or for
// the starred mail, the state rows drive the list: they have the folder and the star. Else the messages drive it.
import { useLiveQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { filterScope } from '../lib/filter-scope'
import { reloadList } from '../lib/reload-lists'
import { messagesRequest, statesRequest } from '../shared/filter-request'
import type { FilterPlan } from '../shared/search-form'
import { useHealthFailure } from './use-health-failure'
import { useMailCollections } from './use-mail-collections'
import { useMailboxes } from './use-mailboxes'

/** The mail of a plan, newest first, and whether the list has as many rows as its limit. Nothing for no plan. */
export function useFilterHits(plan: FilterPlan | null, limit: number) {
    const { states, messages } = useMailCollections()
    const { list, isReady: areBoxesReady } = useMailboxes()
    const where = plan?.where ?? {}
    const folder = plan?.folder ?? ''
    const isByState = folder !== ''
    const isStarred = folder === 'starred'
    const found = filterScope(list, folder, where.mailbox)
    const scope = isStarred ? found.mailboxes : found.folders

    const driver = useLiveQuery({
        queryKey: ['mail-filter-states', folder, scope.join(' '), where.after, where.before, limit],
        query: q =>
            isByState && areBoxesReady
                ? statesRequest(q, states, { scope, isStarred, where, limit })
                : null,
    })
    const ids = isByState ? (driver.data ?? []).map(state => state.message).toSorted() : null
    const query = useLiveQuery({
        queryKey: [
            'mail-filter-messages',
            (ids ?? found.mailboxes).join(' '),
            isByState,
            where.hasFiles,
            where.after,
            where.before,
            limit,
        ],
        query: q =>
            plan && areBoxesReady
                ? messagesRequest(q, messages, {
                      // A list of no id still names one, so that the query reads no row
                      ids: ids && ids.length === 0 ? [''] : ids,
                      mailboxes: found.mailboxes,
                      where,
                      limit,
                  })
                : null,
    })

    const driverFailure = useHealthFailure(driver.collection)
    const queryFailure = useHealthFailure(query.collection)
    const isError =
        query.isLoadingError || query.isCrashed || driver.isLoadingError || driver.isCrashed
    const failure = driverFailure ?? queryFailure ?? (isError ? 'unknown' : null)
    const window = isByState ? driver.data : query.data
    return {
        hits: plan ? (query.data ?? []) : [],
        isFull: Boolean(plan) && (window?.length ?? 0) >= limit,
        isReady: !plan || (query.isReady && (!isByState || driver.isReady)),
        failure: plan ? failure : null,
        isCut: Boolean(plan) && found.isCut,
        retry: () => {
            const reload = async () => {
                // A subscription that the server ended stays ended until its last reader goes: `reload` alone keeps it
                await driver.collection?.cleanup()
                await query.collection?.cleanup()
                await reloadList([states], driver.collection)
                await reloadList([messages], query.collection)
            }
            reload().catch(error => logFailure('mail.search', error))
        },
    }
}
