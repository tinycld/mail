import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import {
    HtmlSurface,
    type HtmlSurfaceState,
    SURFACE_START_HEIGHT,
} from '@tinycld/core/client/file-viewer/HtmlSurface'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import type { useMessageBody } from '../hooks/use-message-body'
import type { Message } from '../hooks/use-messages'
import { CARD_EDGE } from '../lib/card-edge'
import { AttachmentStrip } from './AttachmentStrip'

const CSS = `
body { font-family: system-ui, sans-serif; font-size: 14px; padding: 12px; overflow-wrap: anywhere }
img { max-width: 100%; height: auto }
pre { white-space: pre-wrap }
/* In a narrow frame the widths of the sender give way, so that nothing is cut. The HTML has no \`style\`, and a rule wins
   over an attribute such as \`width\` or \`nowrap\` */
@media (max-width: 640px) {
    table, col, tr, th, td { width: auto; min-width: 0; max-width: 100% }
    th, td, nobr { white-space: normal }
}
`

// Fewer than the 6 requests that a browser sends to one server at one time, so the rest of the app does not wait, and
// fewer than the places of one user at the image route
const PICTURES_AT_ONCE = 4

/** The text of a message and its files. `text` is `useMessageBody` of the message, which its card asks. */
export function MessageBody({
    message,
    text: { body, isError, retry },
    onShown,
}: {
    message: Message
    text: ReturnType<typeof useMessageBody>
    /** What the frame of an HTML text came to. */
    onShown: (state: HtmlSurfaceState) => void
}) {
    // A load that fails for a body that is here already keeps that body
    if (isError && !body) return <Failed retry={retry} message={message} />
    // The height keeps the place of the card, so that the cards below it do not all look near the screen. It is also
    // where the loader of the frame comes next, so the two look like one
    if (!body) {
        return (
            <View style={{ height: SURFACE_START_HEIGHT }}>
                <LoadingState label="Loading" />
            </View>
        )
    }
    return (
        <>
            <BodyText
                html={body.html}
                text={message.body_text}
                onLoadAgain={retry}
                onShown={onShown}
            />
            <AttachmentStrip message={message} shown={body.shown} />
        </>
    )
}

// The frame has no script of the mail and no origin, and loads images of this server only: see `HtmlSurface` of core
function BodyText({
    html,
    text,
    onLoadAgain,
    onShown,
}: {
    html: string | null
    text?: string | null
    /** The token of the pictures can be at its end then, so the body loads again with a new one. */
    onLoadAgain: () => void
    onShown: (state: HtmlSurfaceState) => void
}) {
    if (html === null) {
        return (
            <Text selectable className={`py-3 text-sm text-foreground ${CARD_EDGE}`}>
                {text}
            </Text>
        )
    }
    // With the 12 points of the `body` of `CSS`, the text is at `CARD_EDGE`
    return (
        <View className="px-1 md:px-3">
            <HtmlSurface
                html={html}
                css={CSS}
                ariaLabel="Message text"
                imagesAtOnce={PICTURES_AT_ONCE}
                onLoadAgain={onLoadAgain}
                onShown={onShown}
            />
        </View>
    )
}

function Failed({ retry, message }: { retry: () => void; message: Message }) {
    return (
        <>
            <View className={`flex-row flex-wrap items-center gap-2 py-3 ${CARD_EDGE}`}>
                <Text className="text-sm text-muted-foreground">The text did not load.</Text>
                <Button variant="outline" size="sm" onPress={retry}>
                    <ButtonText>Try again</ButtonText>
                </Button>
            </View>
            <AttachmentStrip message={message} shown={[]} />
        </>
    )
}
