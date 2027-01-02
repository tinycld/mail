import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { useNextPageWait } from '@tinycld/core/client/lib/use-next-page-wait'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { useEffect, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useCanMarkRead } from '../hooks/use-can-mark-read'
import { useCardTurns } from '../hooks/use-card-turns'
import { useLinkPlace } from '../hooks/use-link-place'
import { useLinkedMessage } from '../hooks/use-linked-message'
import { useMarkAsRead } from '../hooks/use-mark-read'
import { type Delivery, useMessages } from '../hooks/use-messages'
import { useNearCards } from '../hooks/use-near-cards'
import { useOpenCards } from '../hooks/use-open-cards'
import { usePageActions } from '../hooks/use-page-actions'
import { useScrollToCard } from '../hooks/use-scroll-to-card'
import { useStableCallback } from '../hooks/use-stable-callback'
import { useThread } from '../hooks/use-thread'
import type { ViewFolder } from '../lib/thread-view'
import { ListNotice } from './ListNotice'
import { MessageCard } from './MessageCard'
import { SubjectHeader } from './SubjectHeader'
import { ThreadToolbar } from './ThreadToolbar'
import { WaitText } from './WaitText'

interface ThreadViewProps {
    id: string
    folder: ViewFolder
    /** The id of a message that starts open. */
    message?: string
}

export function ThreadView({ id, folder, message }: ThreadViewProps) {
    const thread = useThread(id)
    const canMarkRead = useCanMarkRead(thread.mailbox)
    const page = usePageActions({
        id,
        folder,
        rows: thread.rows,
        isWhole: !thread.pages.hasMore && !thread.pages.isStopped,
        canWrite: canMarkRead,
    })
    return (
        <View className="flex-1 bg-background">
            <SubjectHeader row={thread.rows.length > 0 ? thread.subjectRow : undefined} />
            <ThreadToolbar isVisible={page.isShown} actions={page.offered} onAction={page.act} />
            <Messages
                key={id}
                id={id}
                message={message}
                thread={thread}
                canMarkRead={canMarkRead}
            />
        </View>
    )
}

const NOT_SENT: Delivery[] = []

interface MessagesProps {
    id: string
    message?: string
    thread: ReturnType<typeof useThread>
    canMarkRead: boolean
}

function Messages({ id, message, thread, canMarkRead }: MessagesProps) {
    const open = useOpenCards(thread.rows, message)
    const linked = useLinkedMessage(thread, id, message)
    const { scroll, content, card, show, keep, stop } = useScrollToCard(Boolean(message))
    const messages = useMessages(
        id,
        thread.rows.map(row => row.message),
        thread.rows.filter(row => open.isOpen(row.id)).map(row => row.message),
        Boolean(message)
    )
    const turns = useCardTurns({ thread, messages, message, isLinkComing: linked.isComing })
    const { near, onScreen, look, register, scrolledTo, resized, grew } = useNearCards(
        content,
        thread.rows.map(row => row.id)
    )
    // The rows above the linked card give its place, and its text is the last thing that it waits for
    const hasLinkedCard = thread.rows.some(row => row.message === message)
    // Its frame draws the text some time after the load of it, and the card has its height only then
    const [settledCard, setSettledCard] = useState('')
    const onSettled = useStableCallback((card: string) => {
        if (card === message) setSettledCard(card)
    })
    const isCardSettled = settledCard === message || !messages.byId.has(message ?? '')
    const isLinkSettled =
        !linked.isComing &&
        (!hasLinkedCard ||
            (turns.isFirstDone && (messages.isReady || messages.isError) && isCardSettled))
    const isPlaced = useLinkPlace({
        isLink: Boolean(message),
        isReady: thread.isReady,
        isSettled: isLinkSettled,
        place: then =>
            show((to, y) => {
                // The height of now: the event of the last change can still be on its way
                content.current?.measure((_x, _y, _width, height) => {
                    grew(height)
                    keep(y - scrolledTo(to))
                    look()
                    then()
                })
            }),
        giveUp: stop,
    })
    // A link follows its card, so the screen is where that card is, not where the view still stands
    const refresh = () => {
        const isFollowing = show(y => {
            scrolledTo(y)
            look()
        })
        if (!isFollowing && !linked.isComing) look()
    }
    // A link to a message that is gone changes nothing that the view tells of
    const latest = useRef(refresh)
    latest.current = refresh
    useEffect(() => {
        if (!linked.isComing) latest.current()
    }, [linked.isComing])
    const toggle = useStableCallback((row: string, isOpen: boolean) => open.set(row, isOpen))
    const retry = useStableCallback(() => {
        messages.retry()
        thread.retrySubject()
    })
    const markRead = useMarkAsRead()
    if (thread.isError) {
        return (
            <EmptyState
                message="Your mail did not load."
                action={{ label: 'Try again', onPress: thread.retry }}
            />
        )
    }
    if (thread.isReady && thread.rows.length === 0) {
        return <EmptyState message="This message is not here." />
    }
    const cards = thread.rows.map(row => {
        const found = messages.byId.get(row.message)
        return (
            <View
                key={row.id}
                // A phone must not merge this view away: its place is measured
                collapsable={false}
                ref={node => {
                    register(row.id, node)
                    if (row.message === message) card.current = node
                }}
                onLayout={row.message === message ? refresh : undefined}
            >
                <MessageCard
                    row={row}
                    isOpen={open.isOpen(row.id)}
                    message={found}
                    isLeftOut={messages.isLeftOut(row.message)}
                    isError={!found && messages.isError}
                    waitText={found ? null : messages.waitText}
                    isReady={Boolean(found) || messages.isReady}
                    sent={found?.direction === 'out' ? messages.deliveriesOf(found.id) : NOT_SENT}
                    canMarkRead={canMarkRead}
                    isWanted={turns.isWanted(row, near.has(row.id))}
                    // A card that passes the screen while it is covered is not seen
                    isOnScreen={isPlaced && onScreen.has(row.id)}
                    onToggle={toggle}
                    onRetry={retry}
                    onMarkRead={markRead}
                    onSettled={onSettled}
                />
            </View>
        )
    })
    const list = thread.isReady ? (
        <ScrollView
            ref={scroll}
            className="flex-1"
            keyboardShouldPersistTaps="handled"
            onLayout={event => {
                resized(event.nativeEvent.layout.height)
                refresh()
            }}
            onContentSizeChange={(_width, height) => {
                grew(height)
                refresh()
            }}
            scrollEventThrottle={100}
            onScroll={event => {
                scrolledTo(event.nativeEvent.contentOffset.y)
                look()
            }}
            onScrollEndDrag={look}
            onMomentumScrollEnd={look}
            onScrollBeginDrag={stop}
            onTouchStart={stop}
        >
            <View
                ref={content}
                aria-hidden={!isPlaced}
                className={isPlaced ? '' : 'opacity-0 web:invisible'}
            >
                <ListNotice
                    isFull={thread.pages.isStopped}
                    isStale={thread.pages.isStale || messages.isStale}
                    onRebuild={thread.rebuild}
                    onReload={() => {
                        thread.reloadStale()
                        messages.reloadStale()
                    }}
                />
                {cards}
                <Older pages={thread.pages} />
            </View>
        </ScrollView>
    ) : null
    return (
        <View className="flex-1">
            {list}
            <Cover isVisible={!thread.isReady || !isPlaced} />
        </View>
    )
}

/** One loader over the cards: it stays the same one from the load of the thread to the place of a linked message. */
function Cover({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="absolute inset-0 bg-background">
            <PageLoading />
        </View>
    )
}

function Older({ pages }: { pages: ReturnType<typeof useThread>['pages'] }) {
    const waitText = useNextPageWait(pages.isLoadingMore)
    if (!pages.hasMore) return null
    if (waitText !== null) return <WaitText text={waitText} />
    return (
        <View className="items-center py-3">
            <Button
                variant="outline"
                size="sm"
                isDisabled={pages.isLoadingMore}
                onPress={pages.fetch}
            >
                <ButtonText>Show older messages</ButtonText>
            </Button>
        </View>
    )
}
