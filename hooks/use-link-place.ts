import { useEffect, useState } from 'react'
import { useStableCallback } from './use-stable-callback'

const MOST_COVERED_MS = 10_000
// The time that a measure has to answer before the cover goes without it
const MEASURE_MS = 500

interface Link {
    isLink: boolean
    /** False while the thread has no cards. */
    isReady: boolean
    /** True when nothing more can move the message, also when it is gone or did not load. */
    isSettled: boolean
    /** Scrolls to the card of the message and calls `then` after; false when there is no card. */
    place: (then: () => void) => boolean
    /** Ends the wish for a card, so that a late one does not move the view. */
    giveUp: () => void
}

/**
 * False while the thread of a link still looks for its message and loads its text: the screen covers the cards then, so
 * the person sees one loader and then the message. After ten seconds the screen shows what it has.
 */
export function useLinkPlace({ isLink, isReady, isSettled, place, giveUp }: Link) {
    const [isPlaced, setPlaced] = useState(!isLink)
    const [isLate, setLate] = useState(false)
    useEffect(() => {
        if (isPlaced) return
        const timer = setTimeout(() => setLate(true), MOST_COVERED_MS - MEASURE_MS)
        return () => clearTimeout(timer)
    }, [isPlaced])
    const placeNow = useStableCallback(() => {
        if (place(() => setPlaced(true))) return
        giveUp()
        setPlaced(true)
    })
    useEffect(() => {
        if (isPlaced || !isReady || !(isSettled || isLate)) return
        placeNow()
    }, [isPlaced, isReady, isSettled, isLate, placeNow])
    // A measure that gives no answer must not keep the cover
    useEffect(() => {
        if (isPlaced || !isReady || !isLate) return
        const end = setTimeout(() => setPlaced(true), MEASURE_MS)
        return () => clearTimeout(end)
    }, [isPlaced, isReady, isLate])
    return isPlaced
}
