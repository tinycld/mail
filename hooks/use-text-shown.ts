import type { HtmlSurfaceState } from '@tinycld/core/client/file-viewer/HtmlSurface'
import { useState } from 'react'
import type { useMessageBody } from './use-message-body'
import type { Message } from './use-messages'

interface Card {
    message: Message
    text: ReturnType<typeof useMessageBody>
    /** Called when the frame of the card ends its loader, with the text or with why it is not there. */
    onFrameEnd: (message: string) => void
}

/**
 * Whether the person has the text of the card in front of them. An HTML text is there only when its frame drew it, which
 * is after the load of it, and only while the frame still has it. A message with a virus shows all that it has at once.
 */
export function useTextShown({ message, text, onFrameEnd }: Card) {
    const [frame, setFrame] = useState<{ html: string; state: HtmlSurfaceState } | null>(null)
    const isBlocked = message.verdict === 'virus'
    const html = text.body?.html
    // Of the text that is here now: a new one has a new frame
    const state = frame && frame.html === html ? frame.state : null
    return {
        isShown: isBlocked || html === null || state === 'document',
        onShown: (state: HtmlSurfaceState) => {
            if (!html) return
            setFrame({ html, state })
            if (state !== 'loading') onFrameEnd(message.id)
        },
    }
}
