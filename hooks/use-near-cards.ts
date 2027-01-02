import { type ComponentRef, type RefObject, useRef, useState } from 'react'
import type { View } from 'react-native'
import { isOnScreen, mergeOnScreen } from '../lib/on-screen'

type Node = ComponentRef<typeof View>

// On web each measure answers in a later turn, so several are asked for at one time
const AT_ONCE = 8

/**
 * The cards of a scroll view that were near its screen: on it, or less than one screen away. A card stays in the set, so
 * nothing that it loaded goes away. `content` is the view that holds all the cards, and `order` their ids from the top.
 */
export function useNearCards(content: RefObject<Node | null>, order: readonly string[]) {
    const nodes = useRef(new Map<string, Node>())
    const screen = useRef({ top: 0, height: 0, contentHeight: 0 })
    const ids = useRef(order)
    ids.current = order
    const [near, setNear] = useState<ReadonlySet<string>>(new Set())
    const [onScreen, setOnScreen] = useState<ReadonlySet<string>>(new Set())
    const looks = useRef(0)
    // Where the last measure found each card
    const places = useRef(new Map<string, { y: number; height: number }>())

    // One change of the state for all cards of one look: each change draws the thread again
    const add = (found: string[]) =>
        setNear(now => (found.every(id => now.has(id)) ? now : new Set([...now, ...found])))

    const show = (next: (before: ReadonlySet<string>) => string[]) =>
        setOnScreen(now => {
            const visible = next(now)
            const isSame = now.size === visible.length && visible.every(id => now.has(id))
            return isSame ? now : new Set(visible)
        })

    // Measures, because a layout event does not tell that a card only moved, as when one above it gets its text. It
    // measures few cards of a long thread: a search for the first one in range, then the cards up to the end of it
    const look = () => {
        const { top, height, contentHeight } = screen.current
        const all = content.current
        // A content with no height yet has no place for the screen
        if (!all || height === 0 || contentHeight === 0) return
        const list = ids.current
        const from = top - height
        const to = top + 2 * height
        const found: string[] = []
        const visible: string[] = []
        const measured = new Set<string>()
        const turn = ++looks.current
        // A later look knows better where the screen is
        const done = (next: (before: ReadonlySet<string>) => string[]) => {
            add(found)
            if (turn === looks.current) show(next)
        }
        // A card that this look did not reach is where the last one found it, and the screen can have left that place
        const isStillOn = (id: string) => {
            const place = places.current.get(id)
            return nodes.current.has(id) && !!place && isOnScreen(place, screen.current)
        }
        const cutShort = () =>
            done(before => mergeOnScreen(before, { visible, measured, isStillOn }))

        const measure = (at: number, then: (y: number, ofCard: number) => void) => {
            const id = list[at] ?? ''
            const node = nodes.current.get(id)
            // A card that went away ends this look: what it found stays, also the answers that are still to come
            if (!node) setTimeout(cutShort)
            else {
                node.measureLayout(all, (_x, y, _width, ofCard) => {
                    places.current.set(id, { y, height: ofCard })
                    then(y, ofCard)
                })
            }
        }
        // The answers come in the order of the calls, so the last one ends the group
        const collect = (start: number) => {
            const end = Math.min(start + AT_ONCE, list.length)
            let isPast = false
            for (let at = start; at < end; at += 1) {
                measure(at, (y, ofCard) => {
                    measured.add(list[at] ?? '')
                    if (y < to) found.push(list[at] ?? '')
                    else isPast = true
                    if (isOnScreen({ y, height: ofCard }, { top, height })) {
                        visible.push(list[at] ?? '')
                    }
                    if (at < end - 1) return
                    if (isPast || end === list.length) done(() => visible)
                    else collect(end)
                })
            }
        }
        const search = (low: number, high: number) => {
            if (low >= high) {
                if (low < list.length) collect(low)
                return
            }
            const middle = Math.floor((low + high) / 2)
            measure(middle, (y, ofCard) => {
                if (y + ofCard > from) search(low, middle)
                else search(middle + 1, high)
            })
        }
        search(0, list.length)
    }

    return {
        near,
        /** The cards that are on the screen now, by `isOnScreen`. */
        onScreen,
        look,
        register: (id: string, node: Node | null) => {
            if (node) nodes.current.set(id, node)
            else nodes.current.delete(id)
        },
        /**
         * The place of the screen in the content. A scroll to a place past the end stops at the end: gives the place
         * where it is.
         */
        scrolledTo: (top: number) => {
            const { height, contentHeight } = screen.current
            screen.current.top = Math.max(Math.min(top, contentHeight - height), 0)
            return screen.current.top
        },
        resized: (height: number) => {
            screen.current.height = height
        },
        grew: (contentHeight: number) => {
            screen.current.contentHeight = contentHeight
        },
    }
}
