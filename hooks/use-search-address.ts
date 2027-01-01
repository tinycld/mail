import { useUrlStateSync } from '@tinycld/core/client/lib/use-url-state-sync'
import { useMemo } from 'react'
import { paramsOfSearch, type Search, searchOfParams } from '../lib/search-hits'
import { useMailSearchStore } from '../stores/mail-search-store'

const read = (): Search => {
    const { form, pages } = useMailSearchStore.getState()
    return { form, pages }
}
const write = (search: Search) => useMailSearchStore.getState().show(search)
const isSame = (a: Search, b: Search) =>
    JSON.stringify(paramsOfSearch(a)) === JSON.stringify(paramsOfSearch(b))

/** Keeps the search and the parameters of the list page in step. `params` are those of this page. */
export function useSearchAddress(params: Record<string, string | undefined>) {
    const text = JSON.stringify(paramsOfSearch(searchOfParams(params)))
    const urlValue = useMemo(() => searchOfParams(JSON.parse(text)), [text])
    useUrlStateSync<Search>({
        isReady: true,
        urlValue,
        params: params as Record<string, string>,
        format: paramsOfSearch,
        read,
        write,
        subscribe: useMailSearchStore.subscribe,
        isEqual: isSame,
    })
}
