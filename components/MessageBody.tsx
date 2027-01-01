import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import { useMessageBody } from '../hooks/use-message-body'
import type { Message } from '../hooks/use-messages'
import { AttachmentStrip } from './AttachmentStrip'

const CSS = `
body { font-family: system-ui, sans-serif; font-size: 14px; padding: 12px; overflow-wrap: anywhere }
img { max-width: 100%; height: auto }
pre { white-space: pre-wrap }
`

/** The text of a message and its files. */
export function MessageBody({ message }: { message: Message }) {
    const { body, isError, retry } = useMessageBody(message)
    if (isError) return <Failed retry={retry} message={message} />
    if (!body) return <LoadingState />
    return (
        <>
            <BodyText html={body.html} text={message.body_text} />
            <AttachmentStrip message={message} shown={body.shown} />
        </>
    )
}

// The frame has no script of the mail and no origin, and loads images of this server only: see `HtmlSurface` of core
function BodyText({ html, text }: { html: string | null; text?: string | null }) {
    if (html === null) {
        return (
            <Text selectable className="p-3 text-sm text-foreground">
                {text}
            </Text>
        )
    }
    return <HtmlSurface html={html} css={CSS} ariaLabel="Message text" />
}

function Failed({ retry, message }: { retry: () => void; message: Message }) {
    return (
        <>
            <View className="flex-row flex-wrap items-center gap-2 p-3">
                <Text className="text-sm text-muted-foreground">The text did not load.</Text>
                <Button variant="outline" size="sm" onPress={retry}>
                    <ButtonText>Try again</ButtonText>
                </Button>
            </View>
            <AttachmentStrip message={message} shown={[]} />
        </>
    )
}
