import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useTouchTarget } from '@tinycld/core/client/lib/use-touch-target'
import { formatDateTime } from '@tinycld/core/shared/lib/format-utils'
import { Pressable, Text, View } from 'react-native'
import { useMarkRead } from '../hooks/use-mark-read'
import type { Message, useMessages } from '../hooks/use-messages'
import type { ThreadMessage } from '../hooks/use-thread'
import { CARD_EDGE } from '../lib/card-edge'
import { DeliveryBadge } from './DeliveryBadge'
import { MessageBody } from './MessageBody'
import { UnreadMark } from './RowMarks'
import { WaitText } from './WaitText'

interface CardProps {
    row: ThreadMessage
    isOpen: boolean
    onToggle: (isOpen: boolean) => void
    messages: ReturnType<typeof useMessages>
    canMarkRead: boolean
    /** False while the open card waits for its turn to load its HTML. */
    isWanted: boolean
}

export function MessageCard({ row, isOpen, onToggle, messages, canMarkRead, isWanted }: CardProps) {
    return (
        <View role="article" className="border-b border-border">
            <ClosedCard
                isVisible={!isOpen}
                row={row}
                message={messages.byId.get(row.message)}
                isLeftOut={messages.isLeftOut(row.message)}
                onPress={() => onToggle(true)}
            />
            <OpenCard
                isVisible={isOpen}
                row={row}
                messages={messages}
                canMarkRead={canMarkRead}
                isWanted={isWanted}
                onClose={() => onToggle(false)}
            />
        </View>
    )
}

interface ClosedProps {
    isVisible: boolean
    row: ThreadMessage
    /** Undefined until the row comes: the card then has the date only. */
    message?: Message
    /** The row does not come before the card opens. */
    isLeftOut: boolean
    onPress: () => void
}

const senderOf = (message?: Message) => message?.from_name || message?.from_address || ''

function ClosedCard({ isVisible, row, message, isLeftOut, onPress }: ClosedProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    const date = formatDateTime(row.receivedAt)
    const sender = senderOf(message)
    const from = sender ? ` from ${sender}` : ''
    const firstLine = isLeftOut ? 'Open to read' : sender
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Show message of ${date}${from}`}
            onPress={onPress}
            className={`justify-center py-2 web:focus-visible:ring-2 web:focus-visible:ring-ring ${CARD_EDGE} ${touchTarget}`}
        >
            <GutterMark isVisible={!row.seen} />
            <View>
                <View className="flex-row justify-between gap-2">
                    <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground">
                        {firstLine}
                    </Text>
                    <Text className="text-xs text-muted-foreground">{date}</Text>
                </View>
                <Text numberOfLines={1} className="text-xs text-muted-foreground">
                    {message?.snippet}
                </Text>
            </View>
        </Pressable>
    )
}

interface OpenProps {
    row: ThreadMessage
    messages: ReturnType<typeof useMessages>
    canMarkRead: boolean
    isWanted: boolean
    onClose: () => void
}

function OpenCard({ isVisible, ...props }: OpenProps & { isVisible: boolean }) {
    if (!isVisible) return null
    return <OpenContent {...props} />
}

function OpenContent(props: OpenProps) {
    const { byId, isReady, isError, retry, waitText } = props.messages
    const message = byId.get(props.row.message)
    if (message) return <Shown {...props} message={message} />
    if (isError) {
        return (
            <EmptyState
                message="This message did not load."
                action={{ label: 'Try again', onPress: retry }}
            />
        )
    }
    if (waitText !== null) return <WaitText text={waitText} />
    if (!isReady) return <LoadingState />
    return <EmptyState message="This message is not here." />
}

function Shown(props: OpenProps & { message: Message }) {
    const { row, messages, canMarkRead, isWanted, onClose, message } = props
    useMarkRead(row.id, canMarkRead && !row.seen)
    const from = message.from_name
        ? `${message.from_name} <${message.from_address ?? ''}>`
        : (message.from_address ?? '')
    const sent = message.direction === 'out' ? messages.deliveriesOf(message.id) : []
    return (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Hide message of ${formatDateTime(row.receivedAt)}`}
                onPress={onClose}
                className={`flex-row items-start gap-2 pt-3 web:focus-visible:ring-2 web:focus-visible:ring-ring ${CARD_EDGE}`}
            >
                <GutterMark isVisible={!row.seen} />
                <View className="min-w-0 flex-1">
                    <Text className="text-sm font-semibold text-foreground">{from}</Text>
                    <Line label="To" value={message.to_text} />
                    <Line label="Cc" value={message.cc_text} />
                </View>
                <Text className="text-xs text-muted-foreground">
                    {formatDateTime(row.receivedAt)}
                </Text>
            </Pressable>
            <View className={CARD_EDGE}>
                <DeliveryBadge rows={sent} />
            </View>
            <Content message={message} isWanted={isWanted} />
        </>
    )
}

function Line({ label, value }: { label: string; value?: string | null }) {
    if (!value) return null
    return (
        <Text numberOfLines={2} className="text-xs text-muted-foreground">
            {label}: {value}
        </Text>
    )
}

// The server gives neither the text nor the files of such a message
function Content({ message, isWanted }: { message: Message; isWanted: boolean }) {
    if (message.verdict === 'virus') {
        return (
            <Text className={`py-3 text-sm text-danger ${CARD_EDGE}`}>
                This message has a virus. Its text and files are blocked.
            </Text>
        )
    }
    return <MessageBody message={message} isWanted={isWanted} />
}

function GutterMark({ isVisible }: { isVisible: boolean }) {
    return (
        <View className="absolute top-4 left-1 md:left-2">
            <UnreadMark isVisible={isVisible} />
        </View>
    )
}
