import { useRef } from 'react'

/**
 * `value` when it is complete, else the last complete one, and `undefined` before the first. A live query whose key has
 * ids starts again with each new id, and has no rows until the server answers: the screen must not go empty for that.
 */
export function useLastComplete<T>(isComplete: boolean, value: T) {
    const last = useRef<T | undefined>(undefined)
    if (isComplete) last.current = value
    return last.current
}
