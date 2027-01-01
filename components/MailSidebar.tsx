import {
    SidebarDivider,
    SidebarItem,
    SidebarNav,
    SidebarSlot,
} from '@tinycld/core/client/components/sidebar-primitives'
import { openHelpPackage } from '@tinycld/core/client/lib/help/open-help'
import { HelpCircle, Inbox } from 'lucide-react-native'
import { useFolderCounts } from '../hooks/use-folder-counts'
import { type Mailbox, useMailboxes } from '../hooks/use-mailboxes'
import { useShownView } from '../hooks/use-shown-view'
import { openList } from '../lib/mail-href'
import { ALL_INBOXES } from '../lib/thread-view'
import { MailboxSection } from './MailboxSection'

export function MailSidebar() {
    const mailboxes = useMailboxes()
    const counts = useFolderCounts(mailboxes.list)
    const shown = useShownView(mailboxes)
    const sections = mailboxes.list.map((mailbox, index) => (
        <MailboxSection
            key={mailbox.id}
            mailbox={mailbox}
            counts={counts}
            shown={
                shown && !shown.isAllInboxes && shown.mailboxes[0] === mailbox.id
                    ? shown.folder
                    : null
            }
            // The own mailbox is the first one
            isOpenAtFirst={index === 0}
        />
    ))
    return (
        <SidebarNav>
            <AllInboxesItem
                mailboxes={mailboxes.list}
                counts={counts}
                isActive={shown?.isAllInboxes === true}
            />
            {sections}
            <SidebarDivider />
            <SidebarSlot name="core.sidebarAfterLabels" />
            <SidebarItem
                label="Help"
                icon={HelpCircle}
                closesDrawer
                onPress={() => openHelpPackage('mail')}
            />
        </SidebarNav>
    )
}

interface AllInboxesItemProps {
    mailboxes: Mailbox[]
    counts: Map<string, number>
    isActive: boolean
}

function AllInboxesItem({ mailboxes, counts, isActive }: AllInboxesItemProps) {
    if (mailboxes.length < 2) return null
    const unread = mailboxes.reduce(
        (total, box) => total + (counts.get(box.folders.inbox ?? '') ?? 0),
        0
    )
    return (
        <SidebarItem
            label="All Inboxes"
            icon={Inbox}
            badge={unread || undefined}
            isActive={isActive}
            closesDrawer
            onPress={() => openList({ folder: ALL_INBOXES })}
        />
    )
}
