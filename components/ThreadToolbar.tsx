import { View } from 'react-native'
import type { ActionId } from '../lib/thread-action-list'
import { ActionToolbar } from './ActionToolbar'

interface ThreadToolbarProps {
    /** False for a person who must not change this mail, and while the thread loads. */
    isVisible: boolean
    actions: ActionId[]
    onAction: (id: ActionId) => void
}

export function ThreadToolbar({ isVisible, actions, onAction }: ThreadToolbarProps) {
    if (!isVisible) return null
    return (
        <View className="border-b border-border px-3 pb-1 md:px-6">
            <ActionToolbar actions={actions} onAction={onAction} />
        </View>
    )
}
