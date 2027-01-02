import type { ComponentRef, RefObject } from 'react'
import type { View } from 'react-native'

/** A device has no wheel: a drag or a touch of the view is how the person stops there. */
export function useStopOnWheel(
    _view: RefObject<ComponentRef<typeof View> | null>,
    _stop: () => void
) {}
