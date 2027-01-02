// When a card of a thread is on the screen: the one definition, for the mark as read

/** The top of a card: its sender and the first lines of its text. */
export const HEAD = 100

interface Card {
    y: number
    height: number
}

/**
 * True when the head of the card is wholly in the window, or when the card covers at least half of the window, which a
 * card taller than the window does also with its head above it. `screen.top` is the place of the window in the content.
 */
export function isOnScreen({ y, height }: Card, screen: { top: number; height: number }) {
    // A scroll position can have a part of a point
    const slack = 1
    const bottom = screen.top + screen.height
    const covered = Math.min(y + height, bottom) - Math.max(y, screen.top)
    if (covered >= screen.height / 2) return true
    return y >= screen.top - slack && y + Math.min(height, HEAD) <= bottom + slack
}

interface Part {
    visible: string[]
    measured: ReadonlySet<string>
    /** False for a card that went away, or that the screen left since its last measure. */
    isStillOn: (id: string) => boolean
}

/** The cards on the screen after a look that did not reach all of them: `before` still says the others. */
export function mergeOnScreen(before: ReadonlySet<string>, { visible, measured, isStillOn }: Part) {
    const others = [...before].filter(id => !measured.has(id) && isStillOn(id))
    return [...others, ...visible]
}
