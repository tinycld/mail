import { type ComponentRef, type RefObject, useRef, useState } from 'react'
import type { View } from 'react-native'

type Node = ComponentRef<typeof View>

/**
 * The cards of a scroll view that were near its screen: on it, or less than one screen away. A card stays in the set, so
 * nothing that it loaded goes away. `content` is the view that holds all the cards.
 */
export function useNearCards(content: RefObject<Node | null>) {
    const nodes = useRef(new Map<string, Node>())
    const screen = useRef({ top: 0, height: 0, contentHeight: 0 })
    const [near, setNear] = useState<ReadonlySet<string>>(new Set())

    const add = (id: string) => setNear(now => (now.has(id) ? now : new Set(now).add(id)))

    // Measures, because a layout event does not tell that a card only moved, as when one above it gets its text
    const look = () => {
        const { top, height } = screen.current
        const all = content.current
        if (!all || height === 0) return
        for (const [id, node] of nodes.current) {
            if (near.has(id)) continue
            node.measureLayout(all, (_x, y, _width, ofCard) => {
                if (y < top + 2 * height && y + ofCard > top - height) add(id)
            })
        }
    }

    return {
        near,
        look,
        register: (id: string, node: Node | null) => {
            if (node) nodes.current.set(id, node)
            else nodes.current.delete(id)
        },
        /** The place of the screen in the content. A scroll to a place past the end stops at the end. */
        scrolledTo: (top: number) => {
            const { height, contentHeight } = screen.current
            screen.current.top = Math.max(Math.min(top, contentHeight - height), 0)
        },
        resized: (height: number) => {
            screen.current.height = height
        },
        grew: (contentHeight: number) => {
            screen.current.contentHeight = contentHeight
        },
    }
}
