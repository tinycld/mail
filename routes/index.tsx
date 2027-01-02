import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { useParams } from 'one'
import { Text, View } from 'react-native'
import { DraftList } from '../components/DraftList'
import { ListHeader } from '../components/ListHeader'
import { MailSearch } from '../components/MailSearch'
import { ThreadList } from '../components/ThreadList'
import { useMailPage } from '../hooks/use-mail-page'
import type { MailParams } from '../lib/thread-view'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function MailPage() {
    const params = useParams<Record<keyof MailParams, string>>() as MailParams
    const page = useMailPage(params)
    return (
        <View className="flex-1 bg-background">
            <DocumentTitle pkg="Mail" title={page.leaf} />
            <ListHeader
                title={page.title}
                mailbox={page.mailboxName}
                unread={page.unread}
                view={page.view}
            />
            <MailSearch params={params as Record<string, string | undefined>}>
                <Notice text={page.notice} />
                <List page={page} />
            </MailSearch>
        </View>
    )
}

function Notice({ text }: { text: string | null }) {
    if (text === null) return null
    return <Text className="px-3 pb-2 text-sm text-muted-foreground md:px-6">{text}</Text>
}

function List({ page }: { page: ReturnType<typeof useMailPage> }) {
    if (page.isError) {
        return (
            <EmptyState
                message="Your mail did not load."
                action={{ label: 'Try again', onPress: page.retry }}
            />
        )
    }
    if (!page.isReady) return <PageLoading />
    if (!page.view) return <EmptyState message="You have no mailbox yet." />
    // Another view starts at its first page
    const key = `${page.view.mailboxes.join(' ')}:${page.view.folder}:${page.view.isUnreadOnly}`
    if (page.view.folder === 'drafts') {
        return <DraftList key={key} mailboxes={page.view.mailboxes} />
    }
    return (
        <ThreadList
            key={key}
            view={page.view}
            emptyText={page.emptyText}
            mailboxOf={page.mailboxOf}
        />
    )
}
