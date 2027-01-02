import type { ComponentRef, RefObject } from 'react'
import type { ScrollView } from 'react-native'

/** A device has no wheel and no scrollbar: a drag or a touch of the view is how the person stops there. */
export function useStopOnWheel(
    _view: RefObject<ComponentRef<typeof ScrollView> | null>,
    _stop: () => void
) {
    return { isMoved: () => false, afterScroll: () => {} }
}
