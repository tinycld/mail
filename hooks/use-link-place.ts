import { useEffect, useState } from 'react'

/**
 * False while the thread of a link still looks for its message and loads its text: the screen covers the cards then, so
 * the person sees one loader and then the message. `isSettled` is true when nothing more can move the message, also when
 * it is gone or did not load. `place` scrolls to it and calls `then` after; it gives false when there is no card.
 */
export function useLinkPlace(
    isLink: boolean,
    isSettled: boolean,
    place: (then: () => void) => boolean
) {
    const [isPlaced, setPlaced] = useState(!isLink)
    // After each draw: on a phone the card can have no place yet at the first one
    useEffect(() => {
        if (isPlaced || !isSettled) return
        if (!place(() => setPlaced(true))) setPlaced(true)
    })
    return isPlaced
}
