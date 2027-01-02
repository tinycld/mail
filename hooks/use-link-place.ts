import { useEffect, useState } from 'react'
import { useMessageBody } from './use-message-body'
import type { Message } from './use-messages'
import { useStableCallback } from './use-stable-callback'

const MOST_COVERED_MS = 10_000
// The time that a measure has to answer before the cover goes without it
const MEASURE_MS = 500

interface Link {
    isLink: boolean
    /** False while the thread has no cards. */
    isReady: boolean
    /** True when the thread and its rows can no more move the message, also when it is gone or did not load. */
    isThreadSettled: boolean
    /** The row of the card of the message, while it has one. */
    card: Message | undefined
    /** The frame of that card ended its loader: the card has its height then. */
    isFrameEnded: boolean
    /** Scrolls to the card of the message and calls `then` after; false when there is no card. */
    place: (then: () => void) => boolean
    /** Ends the wish for a card, so that a late one does not move the view. */
    giveUp: () => void
}

/**
 * False while the thread of a link still looks for its message and loads its text: the screen covers the cards then, so
 * the person sees one loader and then the message. After ten seconds the screen shows what it has.
 */
export function useLinkPlace(link: Link) {
    const { isLink, isReady, isThreadSettled, card, isFrameEnded, place, giveUp } = link
    const [isPlaced, setPlaced] = useState(!isLink)
    const [isLate, setLate] = useState(false)
    // Only until the place: a body that stays asked for keeps its old image token
    const text = useMessageBody(isPlaced ? undefined : card, false)
    // A message with a virus and one with no HTML have no frame, and neither has a body that did not load
    const hasNoFrame =
        !card ||
        card.verdict === 'virus' ||
        text.body?.html === null ||
        (text.isError && !text.body)
    const isSettled = isThreadSettled && (hasNoFrame || isFrameEnded)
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
