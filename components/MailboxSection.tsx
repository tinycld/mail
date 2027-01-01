import { SidebarItem } from '@tinycld/core/client/components/sidebar-primitives'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useTouchTarget } from '@tinycld/core/client/lib/use-touch-target'
import {
    AlertTriangle,
    Archive,
    ChevronDown,
    ChevronRight,
    File,
    Inbox,
    type LucideIcon,
    Mail,
    Send,
    Star,
    Trash2,
} from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import type { Mailbox } from '../hooks/use-mailboxes'
import { openList } from '../lib/mail-href'
import { type ViewFolder, viewParams } from '../lib/thread-view'
import { useMailSidebarStore } from '../stores/mail-sidebar-store'

const FOLDERS: { folder: ViewFolder; label: string; icon: LucideIcon }[] = [
    { folder: 'inbox', label: 'Inbox', icon: Inbox },
    { folder: 'starred', label: 'Starred', icon: Star },
    { folder: 'sent', label: 'Sent', icon: Send },
    { folder: 'drafts', label: 'Drafts', icon: File },
    { folder: 'all', label: 'All Mail', icon: Mail },
    { folder: 'junk', label: 'Spam', icon: AlertTriangle },
    { folder: 'trash', label: 'Trash', icon: Trash2 },
    { folder: 'archive', label: 'Archive', icon: Archive },
]

interface MailboxSectionProps {
    mailbox: Mailbox
    counts: Map<string, number>
    /** The folder of this mailbox that the page shows, or null. */
    shown: ViewFolder | null
    isOpenAtFirst: boolean
}

export function MailboxSection({ mailbox, counts, shown, isOpenAtFirst }: MailboxSectionProps) {
    const isOpen = useMailSidebarStore(s => s.open[mailbox.id] ?? isOpenAtFirst)
    const setOpen = useMailSidebarStore(s => s.setOpen)
    const countOf = (folder: ViewFolder) =>
        folder === 'starred' || folder === 'all'
            ? undefined
            : counts.get(mailbox.folders[folder] ?? '') || undefined

    const toggle = () => {
        setOpen(mailbox.id, !isOpen)
        if (!isOpen) openList(viewParams(mailbox.id, 'inbox'))
    }

    return (
        <View role="group" aria-label={mailbox.label}>
            <SectionHeader
                label={mailbox.label}
                isOpen={isOpen}
                unread={countOf('inbox')}
                onPress={toggle}
            />
            <Folders isVisible={isOpen} mailbox={mailbox.id} shown={shown} countOf={countOf} />
        </View>
    )
}

interface SectionHeaderProps {
    label: string
    isOpen: boolean
    unread: number | undefined
    onPress: () => void
}

function SectionHeader({ label, isOpen, unread, onPress }: SectionHeaderProps) {
    const color = useThemeColor('muted-foreground')
    const touchTarget = useTouchTarget()
    const Chevron = isOpen ? ChevronDown : ChevronRight
    return (
        <Pressable
            accessibilityRole="button"
            aria-expanded={isOpen}
            onPress={onPress}
            className={`flex-row items-center gap-1 py-2 pr-3 pl-1 ${touchTarget}`}
        >
            <Chevron size={14} color={color} />
            <Text numberOfLines={1} className="flex-1 text-sm font-semibold text-foreground">
                {label}
            </Text>
            <ClosedCount isVisible={!isOpen} unread={unread} />
        </Pressable>
    )
}

function ClosedCount({ isVisible, unread }: { isVisible: boolean; unread: number | undefined }) {
    if (!isVisible || !unread) return null
    return <CountBadge value={unread} />
}

// The badge of `SidebarItem`, which core does not export
function CountBadge({ value }: { value: number }) {
    const color = useThemeColor('muted-foreground')
    return (
        <View
            className="min-w-[22px] items-center rounded-[10px] px-1.5 py-0.5"
            style={{ backgroundColor: `${color}30` }}
        >
            <Text className="text-[11px] font-semibold text-muted-foreground">{value}</Text>
        </View>
    )
}

interface FoldersProps {
    isVisible: boolean
    mailbox: string
    shown: ViewFolder | null
    countOf: (folder: ViewFolder) => number | undefined
}

function Folders({ isVisible, mailbox, shown, countOf }: FoldersProps) {
    if (!isVisible) return null
    const items = FOLDERS.map(({ folder, label, icon }) => (
        <SidebarItem
            key={folder}
            label={label}
            icon={icon}
            badge={countOf(folder)}
            isActive={shown === folder}
            closesDrawer
            onPress={() => openList(viewParams(mailbox, folder))}
        />
    ))
    return <View>{items}</View>
}
