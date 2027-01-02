import { type ComponentRef, type RefObject, useEffect, useRef } from 'react'
import type { ScrollView } from 'react-native'

/** The keys that scroll a view, or move the focus and the view with it. */
const SCROLL_KEYS = new Set([
    'ArrowUp',
    'ArrowDown',
    'PageUp',
    'PageDown',
    'Home',
    'End',
    ' ',
    'Tab',
])

/**
 * Calls `stop` when the person scrolls the view: by the wheel, the keys or the scrollbar. None of these gives a drag or a
 * touch. `afterScroll` records the place that the app itself scrolled to. `isMoved` is true when the view is at another
 * place with the same content, which only the person does: also a wheel over a frame, which gives this page no event.
 */
export function useStopOnWheel(
    view: RefObject<ComponentRef<typeof ScrollView> | null>,
    stop: () => void
) {
    const last = useRef<{ top: number; height: number } | null>(null)
    // On the web a view has its element, which the types of React Native do not say
    const elementOf = () =>
        (
            view.current as unknown as { getScrollableNode(): HTMLElement } | null
        )?.getScrollableNode()
    const record = (element: HTMLElement) => {
        last.current = { top: element.scrollTop, height: element.scrollHeight }
    }
    const isMoved = () => {
        const element = elementOf()
        if (!element || !last.current) return false
        const { top, height } = last.current
        // The browser moves the view by itself when the content changes, to keep what shows
        return element.scrollHeight === height && Math.abs(element.scrollTop - top) > 1
    }

    // After each render: the view is not there before the thread is
    useEffect(() => {
        const element = elementOf()
        if (!element) return
        const scrolled = () => {
            if (!last.current) return
            if (isMoved()) return stop()
            record(element)
        }
        const pressed = (event: KeyboardEvent) => {
            if (SCROLL_KEYS.has(event.key)) stop()
        }
        // A press on the view itself and on none of its content is on its scrollbar
        const dragged = (event: PointerEvent) => {
            if (event.target === element) stop()
        }
        element.addEventListener('wheel', stop, { passive: true })
        element.addEventListener('scroll', scrolled, { passive: true })
        element.addEventListener('pointerdown', dragged)
        document.addEventListener('keydown', pressed, true)
        return () => {
            element.removeEventListener('wheel', stop)
            element.removeEventListener('scroll', scrolled)
            element.removeEventListener('pointerdown', dragged)
            document.removeEventListener('keydown', pressed, true)
        }
    })

    return {
        isMoved,
        afterScroll: () => {
            const element = elementOf()
            if (element) record(element)
        },
    }
}
