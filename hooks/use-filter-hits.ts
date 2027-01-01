// The mail of filters with no word. No search index reads such a request, so live queries do. With a folder, or for
// the starred mail, the state rows drive the list: they have the folder and the star. Else the messages drive it.
import { eq, gte, inArray, lte } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { reloadList } from '../lib/reload-lists'
import type { FilterPlan } from '../shared/search-form'
import { useMailCollections } from './use-mail-collections'
import { useMailboxes } from './use-mailboxes'

// A list of no id still names one, so that the query reads no row
const some = (ids: string[]) => (ids.length > 0 ? ids : [''])

/** The newest `limit` state rows of the folder of the plan. Null query for a plan with no folder. */
function useDrivingStates(plan: FilterPlan | null, limit: number) {
    const { states } = useMailCollections()
    const { list, isReady: areBoxesReady } = useMailboxes()
    const boxes = list.filter(box => !plan?.where.mailbox || box.id === plan.where.mailbox)
    const folder = plan?.folder
    const isStarred = folder === 'starred'
    const scope = some(
        boxes.flatMap(box => {
            if (isStarred) return [box.id]
            const id = folder ? box.folders[folder] : undefined
            return id ? [id] : []
        })
    ).toSorted()
    const { after, before } = plan?.where ?? {}

    const query = useLiveQuery({
        queryKey: ['mail-filter-states', folder ?? '', scope.join(' '), after, before, limit],
        query: q => {
            if (!folder || !areBoxesReady) return null
            let found = q
                .from({ state: states })
                .where(({ state }) => inArray(isStarred ? state.mailbox : state.folder, scope))
            if (isStarred) found = found.where(({ state }) => eq(state.flagged, true))
            if (after !== undefined) {
                found = found.where(({ state }) => gte(state.received_at, after))
            }
            if (before !== undefined) {
                found = found.where(({ state }) => lte(state.received_at, before))
            }
            return found
                .orderBy(({ state }) => state.received_at, 'desc')
                .orderBy(({ state }) => state.id, 'desc')
                .limit(limit)
        },
    })
    return { query, source: states }
}

/** The mail of a plan, newest first, and whether the list has as many rows as its limit. Nothing for no plan. */
export function useFilterHits(plan: FilterPlan | null, limit: number) {
    const { messages } = useMailCollections()
    const { list, isReady: areBoxesReady } = useMailboxes()
    const driver = useDrivingStates(plan, limit)
    const isByState = Boolean(plan?.folder)
    const ids = some((driver.query.data ?? []).map(state => state.message)).toSorted()
    const boxes = some(
        plan?.where.mailbox ? [plan.where.mailbox] : list.map(box => box.id)
    ).toSorted()
    const { after, before, hasFiles } = plan?.where ?? {}

    const query = useLiveQuery({
        queryKey: [
            'mail-filter-messages',
            isByState ? ids.join(' ') : boxes.join(' '),
            isByState,
            hasFiles,
            after,
            before,
            limit,
        ],
        query: q => {
            if (!plan || !areBoxesReady) return null
            const from = q.from({ message: messages })
            let found = isByState
                ? from.where(({ message }) => inArray(message.id, ids))
                : from.where(({ message }) => inArray(message.mailbox, boxes))
            // With state rows as the driver, this reads only their window: a state has no attachment flag
            if (hasFiles) found = found.where(({ message }) => eq(message.has_attachments, true))
            if (!isByState && after !== undefined) {
                found = found.where(({ message }) => gte(message.received_at, after))
            }
            if (!isByState && before !== undefined) {
                found = found.where(({ message }) => lte(message.received_at, before))
            }
            const ordered = found
                .orderBy(({ message }) => message.received_at, 'desc')
                .orderBy(({ message }) => message.id, 'desc')
            return isByState ? ordered : ordered.limit(limit)
        },
    })

    const window = isByState ? driver.query.data : query.data
    const isError =
        query.isLoadingError ||
        query.isCrashed ||
        driver.query.isLoadingError ||
        driver.query.isCrashed
    return {
        hits: plan ? (query.data ?? []) : [],
        isFull: Boolean(plan) && (window?.length ?? 0) >= limit,
        isReady: !plan || (query.isReady && (!isByState || driver.query.isReady)),
        isError: Boolean(plan) && isError,
        retry: () => {
            reloadList([messages, driver.source], query.collection).catch(error =>
                logFailure('mail.search', error)
            )
        },
    }
}
