import { type DraftRowData, useDrafts } from '../hooks/use-drafts'
import { openDraft } from '../lib/mail-href'
import { ListBody } from './ListBody'
import { MailRow } from './MailRow'

export function DraftList({ mailboxes }: { mailboxes: string[] }) {
    const { rows, ...state } = useDrafts(mailboxes)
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
            list={`${mailboxes.join(' ')}:drafts`}
            rows={rows}
            state={state}
            emptyText="No drafts"
            renderRow={renderRow}
            endThreshold={0.1}
        />
    )
}
