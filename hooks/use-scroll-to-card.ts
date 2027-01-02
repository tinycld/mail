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
    const show = () => {
        if (!isFollowing.current || !content.current) return
        card.current?.measureLayout(content.current, (_x, y) => {
            scroll.current?.scrollTo({ y, animated: false })
        })
    }
    const stop = () => {
        isFollowing.current = false
    }
    useStopOnWheel(content, stop)
    return { scroll, content, card, show, stop }
}
