import { type ComponentRef, type RefObject, useEffect } from 'react'
import type { View } from 'react-native'

/** On the web a view is its element, which the types of React Native do not say. */
type Element = Pick<HTMLElement, 'addEventListener' | 'removeEventListener'>

/** Calls `stop` when the person turns the wheel over `view`. A wheel gives no drag and no touch. */
export function useStopOnWheel(
    view: RefObject<ComponentRef<typeof View> | null>,
    stop: () => void
) {
    // After each render: the view is not there before the thread is
    useEffect(() => {
        const element = view.current as unknown as Element | null
        element?.addEventListener('wheel', stop, { passive: true })
        return () => element?.removeEventListener('wheel', stop)
    })
}
