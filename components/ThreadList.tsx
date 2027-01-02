import { SwipeableRow, SwipeableRowProvider } from '@tinycld/core/client/components/SwipeableRow'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { View } from 'react-native'
import { useListActions } from '../hooks/use-list-actions'
import { type ThreadRowData, useThreadList } from '../hooks/use-thread-list'
import { openThread } from '../lib/mail-href'
import { rowText } from '../lib/row-text'
import { swipeActions } from '../lib/swipe-actions'
import type { ThreadListView } from '../lib/thread-view'
import { BulkBar } from './BulkBar'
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
    const list = `${view.mailboxes.join(' ')}:${view.folder}:${view.isUnreadOnly}`
    const { canWrite, selection, offered, focused, focusIndex, run, drawn } = useListActions({
        list,
        folder: view.folder,
        mailboxes: view.mailboxes,
        rows,
    })
    const isPhone = useBreakpoint() === 'mobile'

    const renderRow = (row: ThreadRowData, onOpen: () => void) => {
        const { subject, sender } = rowText(row)
        const isWritable = canWrite(row.mailbox)
        const toggle = () => selection.toggle(row.thread)
        const open = () => {
            onOpen()
            openThread(row.thread, view.folder)
        }
        // On a phone the boxes take room from the text, so they come with the first selected row
        const hasBox = isWritable && (!isPhone || selection.isSelecting)
        return (
            <SwipeableRow
                rowId={row.thread}
                actions={swipeActions(offered, id => run(id, [row.thread]))}
                enabled={isWritable && !selection.isSelecting}
            >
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
                    select={hasBox ? { isChecked: selection.has(row.thread), toggle } : undefined}
                    isFocused={focused === row.thread}
                    onLongPress={isWritable ? toggle : undefined}
                    onPress={isPhone && selection.isSelecting && isWritable ? toggle : open}
                />
            </SwipeableRow>
        )
    }
    return (
        <View className="min-h-0 flex-1">
            <BulkBar
                count={selection.selected.length}
                isAll={selection.isAll}
                actions={offered}
                onAction={id => run(id, selection.selected)}
                onToggleAll={selection.toggleAll}
                onClear={selection.clear}
            />
            <SwipeableRowProvider>
                <ListBody
                    list={list}
                    rows={rows}
                    state={state}
                    emptyText={emptyText}
                    renderRow={renderRow}
                    focusIndex={focusIndex}
                    drawn={drawn}
                />
            </SwipeableRowProvider>
        </View>
    )
}
