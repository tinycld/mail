import type { HtmlSurfaceState } from '@tinycld/core/client/file-viewer/HtmlSurface'
import { useEffect, useState } from 'react'
import type { useMessageBody } from './use-message-body'
import type { Message } from './use-messages'

interface Card {
    message: Message
    text: ReturnType<typeof useMessageBody>
    /** Called when the card has nothing more to wait for, also when it cannot show its text. */
    onSettled: (message: string) => void
}

/**
 * Whether the person has the text of the card in front of them. An HTML text is there only when its frame drew it, which
 * is after the load of it. A message with a virus shows all that it has at once.
 */
export function useTextShown({ message, text, onSettled }: Card) {
    const [frame, setFrame] = useState<{ html: string; state: HtmlSurfaceState } | null>(null)
    const isBlocked = message.verdict === 'virus'
    const html = text.body?.html
    // Of the text that is here now: a new one has a new frame
    const state = frame && frame.html === html ? frame.state : null
    const isShown = isBlocked || html === null || state === 'document'
    const isSettled = isShown || state !== null || (text.isError && !text.body)
    useEffect(() => {
        if (isSettled) onSettled(message.id)
    }, [isSettled, message.id, onSettled])
    return {
        isShown,
        onShown: (state: HtmlSurfaceState) => {
            if (html) setFrame({ html, state })
        },
    }
}
