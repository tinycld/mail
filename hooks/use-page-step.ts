import { useEffect, useState } from 'react'
import { wantsPage } from '../lib/list-step'
import type { useListPages } from './use-list-pages'

interface Step {
    /** The live query of the list. */
    list: unknown
    pages: ReturnType<typeof useListPages>
    rows: number
    isReady: boolean
    pageSize: number
    most?: number
}

/**
 * One step reads pages until it added enough rows, and gives the function that starts the next step. One page can be too
 * few: a long thread can fill it alone, and a page of drafts is shorter than the screen.
 */
export function usePageStep({ list, pages, rows, isReady, pageSize, most }: Step) {
    const [step, setStep] = useState<{ list: unknown; pages: number; threads: number } | null>(null)
    // Each view starts with its own first step
    const start = step !== null && step.list === list ? step : { pages: 0, threads: 0 }
    const now = { pages: pages.count, threads: rows }
    const isWanted =
        isReady &&
        !pages.isAsked &&
        !pages.isLoadingMore &&
        wantsPage(now, start, pages.hasMore, pageSize, most)
    const { fetch } = pages
    useEffect(() => {
        if (isWanted) fetch()
    }, [isWanted, fetch])

    return () => {
        if (pages.isLoadingMore) return
        setStep({ list, ...now })
        fetch()
    }
}
