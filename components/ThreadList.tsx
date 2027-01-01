import { type ThreadRowData, useThreadList } from '../hooks/use-thread-list'
import { openThread } from '../lib/mail-href'
import type { ThreadListView } from '../lib/thread-view'
import { ListBody } from './ListBody'
import { MailRow } from './MailRow'

interface ThreadListProps {
    view: ThreadListView
    emptyText: string
    /** The name of the mailbox of a row, or null in a list of one mailbox. */
    mailboxOf: (id: string) => string | null
}

export function ThreadList({ view, emptyText, mailboxOf }: ThreadListProps) {
    const { rows, ...state } = useThreadList(view)
    const renderRow = (row: ThreadRowData) => (
        <MailRow
            who={(row.participants ?? '').split(',').filter(Boolean).join(', ')}
            subject={row.subject ?? ''}
            snippet={row.snippet ?? ''}
            receivedAt={row.receivedAt}
            isUnread={row.isUnread}
            isStarred={row.isStarred}
            hasAttachments={row.hasAttachments ?? false}
            messages={row.messages ?? 1}
            mailbox={mailboxOf(row.mailbox)}
            onPress={() => openThread(row.thread)}
        />
    )
    return <ListBody rows={rows} state={state} emptyText={emptyText} renderRow={renderRow} />
}
