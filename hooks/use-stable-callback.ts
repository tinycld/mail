import { useRef, useState } from 'react'

/** One function for the life of the component, which calls the `callback` of the last render. */
export function useStableCallback<A extends unknown[]>(callback: (...args: A) => void) {
    const latest = useRef(callback)
    latest.current = callback
    const [stable] = useState(
        () =>
            (...args: A) =>
                latest.current(...args)
    )
    return stable
}
