import { type DraftRowData, useDrafts } from '../hooks/use-drafts'
import { useFocusedIndex, useListShortcuts } from '../hooks/use-mail-shortcuts'
import { openDraft } from '../lib/mail-href'
import { useMailPlaceStore } from '../stores/mail-place-store'
import { ListBody } from './ListBody'
import { MailRow } from './MailRow'

export function DraftList({ mailboxes }: { mailboxes: string[] }) {
    const { rows, ...state } = useDrafts(mailboxes)
    const list = `${mailboxes.join(' ')}:drafts`
    const keys = rows.map(row => row.id)
    const focusIndex = useFocusedIndex(list, keys)
    useListShortcuts({
        list,
        rows: keys,
        open: index => {
            const id = keys[index]
            if (id === undefined) return
            // As a press does: Back finds the row again
            useMailPlaceStore.getState().keep({ list, row: id, index })
            openDraft(id)
        },
        select: null,
        actions: [],
        act: null,
    })
    const renderRow = (row: DraftRowData, onOpen: () => void) => (
        <MailRow
            who={row.to || 'No recipient'}
            subject={row.subject ?? ''}
            snippet={row.snippet ?? ''}
            receivedAt={row.receivedAt}
            isUnread={false}
            isStarred={false}
            hasAttachments={row.hasAttachments}
            messages={1}
            mailbox={null}
            author={row.author}
            isFocused={keys[focusIndex] === row.id}
            onPress={() => {
                onOpen()
                openDraft(row.id)
            }}
        />
    )
    // The list asks again only after its end was farther away than the threshold, and a page of drafts is shorter than
    // a screen
    return (
        <ListBody
            list={list}
            rows={rows}
            state={state}
            emptyText="No drafts"
            renderRow={renderRow}
            endThreshold={0.1}
            focusIndex={focusIndex}
            drawn={keys[focusIndex]}
        />
    )
}
