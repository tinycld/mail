import type { FlashListRef } from '@shopify/flash-list'
import { useEffect, useRef, useState } from 'react'
import { useMailPlaceStore } from '../stores/mail-place-store'

interface Pages {
    hasMore: boolean
    isLoadingMore: boolean
    isNextFailed: boolean
    loadMore: () => void
}

/**
 * Keeps the row that the person opened, and shows it again when the list mounts again. Not the scroll offset: the last
 * scroll event can be older than the press. A choice of a view forgets the place (`openList`), so that view starts at
 * its top.
 */
export function useListPlace<Row extends { id: string }>(list: string, rows: Row[], pages: Pages) {
    const ref = useRef<FlashListRef<Row>>(null)
    const [isLoaded, setLoaded] = useState(false)
    const [wanted] = useState(() => {
        const { place } = useMailPlaceStore.getState()
        return place?.list === list ? place : null
    })
    const pending = useRef(wanted)
    useEffect(() => {
        const place = pending.current
        if (!place) return
        // A new mount reads the first page only
        if (rows.length <= place.index && pages.hasMore && !pages.isNextFailed) {
            if (!pages.isLoadingMore) pages.loadMore()
            return
        }
        if (!isLoaded) return
        pending.current = null
        // New mail moves the row, and changes the id of its thread row: then the same place in the list
        const found = rows.findIndex(row => row.id === place.row)
        const index = found < 0 ? Math.min(place.index, rows.length - 1) : found
        void ref.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 })
    })
    return {
        ref,
        onLoad: () => setLoaded(true),
        keep: (row: string, index: number) =>
            useMailPlaceStore.getState().keep({ list, row, index }),
    }
}
