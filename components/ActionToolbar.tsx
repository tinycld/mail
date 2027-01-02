import {
    ResponsiveToolbar,
    type ToolbarItem,
} from '@tinycld/core/client/components/ResponsiveToolbar'
import {
    Archive,
    FolderInput,
    Mail,
    MailOpen,
    ShieldAlert,
    ShieldCheck,
    Star,
    StarOff,
    Trash2,
} from 'lucide-react-native'
import { View } from 'react-native'
import { ACTION_LABELS, type ActionId } from '../lib/thread-action-list'

const ICONS: Record<ActionId, typeof Archive> = {
    archive: Archive,
    junk: ShieldAlert,
    notJunk: ShieldCheck,
    trash: Trash2,
    inbox: FolderInput,
    erase: Trash2,
    read: MailOpen,
    unread: Mail,
    star: Star,
    unstar: StarOff,
}

interface ActionToolbarProps {
    actions: ActionId[]
    onAction: (id: ActionId) => void
}

/** The buttons of the actions on threads. What does not fit is in the More menu, which is a sheet on a phone. */
export function ActionToolbar({ actions, onAction }: ActionToolbarProps) {
    const items: ToolbarItem[] = actions.map(id => ({
        type: 'button',
        key: id,
        icon: ICONS[id],
        label: ACTION_LABELS[id],
        onPress: () => onAction(id),
    }))
    // A name of its own: the sidebar has folders with the names of some actions
    return (
        <View role="toolbar" aria-label="Message actions">
            <ResponsiveToolbar items={items} />
        </View>
    )
}
