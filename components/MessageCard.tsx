import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useTouchTarget } from '@tinycld/core/client/lib/use-touch-target'
import { formatDateTime } from '@tinycld/core/shared/lib/format-utils'
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMarkRead } from '../hooks/use-mark-read'
import { useMessageBody } from '../hooks/use-message-body'
import type { Delivery, Message } from '../hooks/use-messages'
import { useTextShown } from '../hooks/use-text-shown'
import type { ThreadMessage } from '../hooks/use-thread'
import { CARD_EDGE } from '../lib/card-edge'
import { DeliveryBadge } from './DeliveryBadge'
import { MessageBody } from './MessageBody'
import { UnreadMark } from './RowMarks'
import { WaitText } from './WaitText'

/**
 * What a card shows. Each value is of this card only, and the functions do not change, so that a change of one card
 * draws no other one.
 */
interface CardProps {
    row: ThreadMessage
    isOpen: boolean
    /** Undefined until the row comes: the card then has the date only. */
    message?: Message
    /** A closed card whose row does not come before it opens. */
    isLeftOut: boolean
    /** While there is no row: whether the load failed, the text of a wait, and whether it ended. */
    isError: boolean
    waitText: string | null
    isReady: boolean
    /** The deliveries of a sent message. */
    sent: Delivery[]
    canMarkRead: boolean
    /** False while the open card waits for its turn to load its HTML. */
    isWanted: boolean
    /** The person sees this card now: see `isOnScreen`. */
    isOnScreen: boolean
    onToggle: (id: string, isOpen: boolean) => void
    onRetry: () => void
    onMarkRead: (id: string) => void
    /** The frame of the open card ended its loader: see `useTextShown`. */
    onFrameEnd: (message: string) => void
}

const isSameList = (a: unknown[], b: unknown[]) =>
    a.length === b.length && a.every((value, at) => value === b[at])

// The list of deliveries is a new one at each draw
const isSameCard = (before: CardProps, after: CardProps) =>
    (Object.keys(after) as (keyof CardProps)[]).every(key =>
        key === 'sent' ? isSameList(before.sent, after.sent) : Object.is(before[key], after[key])
    )

export const MessageCard = memo(function MessageCard(props: CardProps) {
    const { row, isOpen, onToggle } = props
    return (
        <View role="article" className="border-b border-border">
            <ClosedCard
                isVisible={!isOpen}
                row={row}
                message={props.message}
                isLeftOut={props.isLeftOut}
                onPress={() => onToggle(row.id, true)}
            />
            <OpenCard isVisible={isOpen} {...props} />
        </View>
    )
}, isSameCard)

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

function OpenCard({ isVisible, ...props }: CardProps & { isVisible: boolean }) {
    if (!isVisible) return null
    return <OpenContent {...props} />
}

function OpenContent(props: CardProps) {
    const { message, isReady, isError, onRetry, waitText } = props
    if (message) return <Shown {...props} message={message} />
    if (isError) {
        return (
            <EmptyState
                message="This message did not load."
                action={{ label: 'Try again', onPress: onRetry }}
            />
        )
    }
    if (waitText !== null) return <WaitText text={waitText} />
    if (!isReady) return <LoadingState />
    return <EmptyState message="This message is not here." />
}

function Shown(props: CardProps & { message: Message }) {
    const { row, canMarkRead, isWanted, onToggle, onMarkRead, message, sent } = props
    const text = useMessageBody(message, isWanted)
    // A text that still loads, is not drawn yet, or cannot show is not read
    const { isShown, onShown } = useTextShown({ message, text, onFrameEnd: props.onFrameEnd })
    useMarkRead(row.id, canMarkRead && !row.seen && props.isOnScreen && isShown, onMarkRead)
    const from = message.from_name
        ? `${message.from_name} <${message.from_address ?? ''}>`
        : (message.from_address ?? '')
    return (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Hide message of ${formatDateTime(row.receivedAt)}`}
                onPress={() => onToggle(row.id, false)}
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
            <Content message={message} text={text} onShown={onShown} />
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
function Content({
    message,
    text,
    onShown,
}: {
    message: Message
    text: ReturnType<typeof useMessageBody>
    onShown: ReturnType<typeof useTextShown>['onShown']
}) {
    if (message.verdict === 'virus') {
        return (
            <Text className={`py-3 text-sm text-danger ${CARD_EDGE}`}>
                This message has a virus. Its text and files are blocked.
            </Text>
        )
    }
    return <MessageBody message={message} text={text} onShown={onShown} />
}

function GutterMark({ isVisible }: { isVisible: boolean }) {
    return (
        <View className="absolute top-4 left-1 md:left-2">
            <UnreadMark isVisible={isVisible} />
        </View>
    )
}
