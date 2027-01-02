import { useEffect, useState } from 'react'

const MOST_COVERED_MS = 10_000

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
        const timer = setTimeout(() => setLate(true), MOST_COVERED_MS)
        return () => clearTimeout(timer)
    }, [isPlaced])
    // After each draw: on a phone the card can have no place yet at the first one
    useEffect(() => {
        if (isPlaced || !isReady || !(isSettled || isLate)) return
        if (place(() => setPlaced(true))) return
        giveUp()
        setPlaced(true)
    })
    return isPlaced
}
