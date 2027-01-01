import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import type { ActionId } from '../lib/thread-action-list'
import { ActionToolbar } from './ActionToolbar'
import { SelectBox } from './SelectBox'

interface BulkBarProps {
    count: number
    isAll: boolean
    actions: ActionId[]
    onAction: (id: ActionId) => void
    onToggleAll: () => void
    onClear: () => void
}

/** Above the list while rows are selected. */
export function BulkBar({ count, isAll, actions, onAction, onToggleAll, onClear }: BulkBarProps) {
    if (count === 0) return null
    return (
        <View className="flex-row items-center gap-2 border-b border-border px-3 py-1 md:px-6">
            <SelectBox
                label="Select all"
                isChecked={isAll ? true : 'mixed'}
                onPress={onToggleAll}
            />
            <Text className="text-sm text-foreground">{count} selected</Text>
            <View className="min-w-0 flex-1">
                <ActionToolbar actions={actions} onAction={onAction} />
            </View>
            <Button variant="ghost" size="sm" onPress={onClear}>
                <ButtonText>Cancel</ButtonText>
            </Button>
        </View>
    )
}
