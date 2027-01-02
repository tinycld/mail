import { type ComponentRef, useRef } from 'react'
import type { ScrollView, View } from 'react-native'
import { useStopOnWheel } from './use-stop-on-wheel'

/**
 * Keeps one card of a scroll view at its top while the cards above it get their height. It stops when the person scrolls
 * or touches the view. `content` is the view that holds all the cards.
 */
export function useScrollToCard(isWanted: boolean) {
    const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
    const content = useRef<ComponentRef<typeof View>>(null)
    const card = useRef<ComponentRef<typeof View>>(null)
    const isFollowing = useRef(isWanted)
    // How far below the top of the window the card stays
    const below = useRef(0)
    /**
     * False when it does not follow a card, else `then` gets the place that it scrolled to and the place of the card.
     * A scroll past an end of the content stops there, so the card moves when the content does not permit its place.
     */
    const show = (then?: (to: number, y: number) => void) => {
        if (!isFollowing.current || !content.current || !card.current) return false
        card.current.measureLayout(content.current, (_x, y) => {
            // The person can have scrolled while the measure was on its way: the view never moves back
            if (!isFollowing.current) return
            if (watch.isMoved()) return stop()
            const to = y - below.current
            scroll.current?.scrollTo({ y: to, animated: false })
            watch.afterScroll()
            then?.(to, y)
        })
        return true
    }
    /**
     * From now the card stays where it is in the window: near the end of the content it is not at the top, and a text
     * that grows below it must not move it there.
     */
    const keep = (distance: number) => {
        below.current = distance
    }
    const stop = () => {
        isFollowing.current = false
    }
    const watch = useStopOnWheel(scroll, stop)
    return { scroll, content, card, show, keep, stop }
}
