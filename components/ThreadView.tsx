import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { useNextPageWait } from '@tinycld/core/client/lib/use-next-page-wait'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ScrollView, View } from 'react-native'
import { useCanMarkRead } from '../hooks/use-can-mark-read'
import { useLinkedMessage } from '../hooks/use-linked-message'
import { useMessages } from '../hooks/use-messages'
import { useOpenCards } from '../hooks/use-open-cards'
import { usePageActions } from '../hooks/use-page-actions'
import { useScrollToCard } from '../hooks/use-scroll-to-card'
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
    const subject = thread.rows.length > 0 ? { subject: thread.subject } : undefined
    return (
        <View className="flex-1 bg-background">
            <SubjectHeader row={subject} />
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

interface MessagesProps {
    id: string
    message?: string
    thread: ReturnType<typeof useThread>
    canMarkRead: boolean
}

function Messages({ id, message, thread, canMarkRead }: MessagesProps) {
    const open = useOpenCards(thread.rows, message)
    useLinkedMessage(thread, id, message)
    const { scroll, content, card, show, stop } = useScrollToCard(Boolean(message))
    const messages = useMessages(
        id,
        thread.rows.map(row => row.message),
        thread.rows.filter(row => open.isOpen(row.id)).map(row => row.message),
        Boolean(message)
    )
    const withSubject = {
        ...messages,
        retry: () => {
            messages.retry()
            thread.retrySubject()
        },
    }
    if (thread.isError) {
        return (
            <EmptyState
                message="Your mail did not load."
                action={{ label: 'Try again', onPress: thread.retry }}
            />
        )
    }
    if (!thread.isReady) return <PageLoading />
    if (thread.rows.length === 0) return <EmptyState message="This message is not here." />
    const cards = thread.rows.map(row => (
        <View
            key={row.id}
            ref={row.message === message ? card : undefined}
            onLayout={row.message === message ? show : undefined}
        >
            <MessageCard
                row={row}
                isOpen={open.isOpen(row.id)}
                onToggle={isOpen => open.set(row.id, isOpen)}
                messages={withSubject}
                canMarkRead={canMarkRead}
            />
        </View>
    ))
    return (
        <ScrollView
            ref={scroll}
            className="flex-1"
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={show}
            onScrollBeginDrag={stop}
            onTouchStart={stop}
        >
            <View ref={content}>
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
