import { useMessageBody } from './use-message-body'
import type { useMessages } from './use-messages'
import type { ThreadMessage, useThread } from './use-thread'

interface Turns {
    thread: ReturnType<typeof useThread>
    messages: ReturnType<typeof useMessages>
    /** The message of a link. */
    message?: string
    isLinkComing: boolean
}

/**
 * Which open card can load its text. The first one is the card of the linked message, or of the newest. Each other one
 * waits for that text, and then until it is near the screen, so that a long thread does not ask for all at one time.
 */
export function useCardTurns({ thread, messages, message, isLinkComing }: Turns) {
    const first =
        thread.rows.find(row => row.message === message) ??
        (isLinkComing ? undefined : thread.rows[0])
    const row = first ? messages.byId.get(first.message) : undefined
    // The query of the first card, which this keeps also while a person has that card closed
    const { isSettled } = useMessageBody(row, true)
    const isFirstDone =
        first !== undefined && (row ? isSettled : messages.isError || messages.isReady)
    return {
        /** True when the first card has its text, or can never have it. */
        isFirstDone,
        isWanted: (card: ThreadMessage, isNear: boolean) =>
            card.message === first?.message || (isFirstDone && isNear),
    }
}
