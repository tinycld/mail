import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ScrollView, Text, View } from 'react-native'
import { useCanMarkRead } from '../hooks/use-can-mark-read'
import { useMessages } from '../hooks/use-messages'
import { useOpenCards } from '../hooks/use-open-cards'
import { usePageActions } from '../hooks/use-page-actions'
import { useThread } from '../hooks/use-thread'
import type { ViewFolder } from '../lib/thread-view'
import { MessageCard } from './MessageCard'
import { SubjectHeader } from './SubjectHeader'
import { ThreadToolbar } from './ThreadToolbar'

export function ThreadView({ id, folder }: { id: string; folder: ViewFolder }) {
    const thread = useThread(id)
    const canMarkRead = useCanMarkRead(thread.mailbox)
    const page = usePageActions({ id, folder, rows: thread.rows, canWrite: canMarkRead })
    const subject = thread.rows.length > 0 ? { subject: thread.subject } : undefined
    return (
        <View className="flex-1 bg-background">
            <SubjectHeader row={subject} />
            <ThreadToolbar isVisible={page.isShown} actions={page.offered} onAction={page.act} />
            <Messages key={id} id={id} thread={thread} canMarkRead={canMarkRead} />
        </View>
    )
}

interface MessagesProps {
    id: string
    thread: ReturnType<typeof useThread>
    canMarkRead: boolean
}

function Messages({ id, thread, canMarkRead }: MessagesProps) {
    const open = useOpenCards(thread.rows)
    const messages = useMessages(
        id,
        thread.rows.map(row => row.message),
        thread.rows.filter(row => open.isOpen(row.id)).map(row => row.message)
    )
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
        <MessageCard
            key={row.id}
            row={row}
            isOpen={open.isOpen(row.id)}
            onToggle={isOpen => open.set(row.id, isOpen)}
            messages={messages}
            canMarkRead={canMarkRead}
        />
    ))
    return (
        <ScrollView className="flex-1">
            {cards}
            <Older pages={thread.pages} />
        </ScrollView>
    )
}

function Older({ pages }: { pages: ReturnType<typeof useThread>['pages'] }) {
    if (pages.isStopped) {
        return (
            <Text className="p-3 text-center text-sm text-muted-foreground">
                Older messages are not shown
            </Text>
        )
    }
    if (!pages.hasMore) return null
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
