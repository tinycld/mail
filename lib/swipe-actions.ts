import type { SwipeAction } from '@tinycld/core/client/components/SwipeableRow'
import { Archive, Trash2 } from 'lucide-react-native'
import type { ActionId } from './thread-action-list'

const SWIPES: {
    id: ActionId
    icon: SwipeAction['icon']
    label: string
    tone: SwipeAction['tone']
}[] = [
    { id: 'archive', icon: Archive, label: 'Archive', tone: 'primary' },
    { id: 'trash', icon: Trash2, label: 'Trash', tone: 'danger' },
]

/** The buttons behind a row on a phone: those of the actions that the view offers. */
export function swipeActions(offered: ActionId[], run: (id: ActionId) => void): SwipeAction[] {
    return SWIPES.filter(swipe => offered.includes(swipe.id)).map(({ id, ...swipe }) => ({
        ...swipe,
        onPress: () => run(id),
    }))
}
