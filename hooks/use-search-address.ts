import { useAuth } from '@tinycld/core/client/lib/auth'
import { useUrlStateSync } from '@tinycld/core/client/lib/use-url-state-sync'
import { useEffect, useMemo } from 'react'
import { paramsOfSearch, type Search, searchOfParams } from '../lib/search-hits'
import { useMailSearchStore } from '../stores/mail-search-store'

const read = (): Search => {
    const { form, pages, isOfAnother } = useMailSearchStore.getState()
    return { form, pages, isOfAnother }
}
const write = (search: Search) => useMailSearchStore.getState().show(search)
const isSame = (a: Search, b: Search) =>
    Boolean(a.isOfAnother) === Boolean(b.isOfAnother) &&
    JSON.stringify(paramsOfSearch(a)) === JSON.stringify(paramsOfSearch(b))

/**
 * Keeps the search and the parameters of the list page in step. `params` are those of this page. The address says in `by`
 * whose search it is: an older address stays in the history of a browser, and the next person must not get its search.
 */
export function useSearchAddress(params: Record<string, string | undefined>) {
    const { user } = useAuth()
    const isOfAnother = Boolean(params.by) && params.by !== user.id
    const text = JSON.stringify(paramsOfSearch(searchOfParams(isOfAnother ? {} : params)))
    const urlValue = useMemo(
        () => ({ ...searchOfParams(JSON.parse(text)), isOfAnother }),
        [text, isOfAnother]
    )
    useUrlStateSync<Search>({
        isReady: true,
        urlValue,
        params: params as Record<string, string>,
        format: search => {
            const written = paramsOfSearch(search)
            const isEmpty = Object.values(written).every(value => value === undefined)
            return { ...written, by: isEmpty ? undefined : user.id }
        },
        read,
        write,
        subscribe: useMailSearchStore.subscribe,
        isEqual: isSame,
    })
    // After the hook above: this change of the store is what writes the address without the search of the other person
    const isStale = useMailSearchStore(s => s.isOfAnother)
    const settle = useMailSearchStore(s => s.settle)
    useEffect(() => {
        if (isStale) settle()
    }, [isStale, settle])
}
