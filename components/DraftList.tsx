import { type DraftRowData, useDrafts } from '../hooks/use-drafts'
import { openDraft } from '../lib/mail-href'
import { ListBody } from './ListBody'
import { MailRow } from './MailRow'

export function DraftList({ mailboxes }: { mailboxes: string[] }) {
    const { rows, ...state } = useDrafts(mailboxes)
    const renderRow = (row: DraftRowData) => (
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
            onPress={() => openDraft(row.id)}
        />
    )
    return <ListBody rows={rows} state={state} emptyText="No drafts" renderRow={renderRow} />
}
