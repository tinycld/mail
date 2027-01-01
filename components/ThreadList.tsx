import { type ThreadRowData, useThreadList } from '../hooks/use-thread-list'
import { openThread } from '../lib/mail-href'
import { rowText } from '../lib/row-text'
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
    const renderRow = (row: ThreadRowData, onOpen: () => void) => {
        const { subject, sender } = rowText(row)
        return (
            <MailRow
                who={sender}
                subject={subject}
                snippet={row.snippet ?? ''}
                receivedAt={row.receivedAt}
                isUnread={row.isUnread}
                isStarred={row.isStarred}
                hasAttachments={row.hasAttachments ?? false}
                messages={row.messages ?? 1}
                mailbox={mailboxOf(row.mailbox)}
                onPress={() => {
                    onOpen()
                    openThread(row.thread)
                }}
            />
        )
    }
    const list = `${view.mailboxes.join(' ')}:${view.folder}:${view.isUnreadOnly}`
    return (
        <ListBody
            list={list}
            rows={rows}
            state={state}
            emptyText={emptyText}
            renderRow={renderRow}
        />
    )
}
