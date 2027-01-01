import { useState } from 'react'

/**
 * For a list that stopped to show changes: a new number in the key of its live query builds it again, from its first page.
 */
export function useListBuild() {
    const [build, setBuild] = useState(0)
    return { build, rebuild: () => setBuild(now => now + 1) }
}
