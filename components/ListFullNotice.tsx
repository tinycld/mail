import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

/**
 * The connection takes no more subscription. The list keeps its rows, and no change of them shows, so this says it above
 * the list. The client does not tell how many subscriptions it holds, so nothing can stop before the refusal.
 */
export function ListFullNotice({
    isVisible,
    onReload,
}: {
    isVisible: boolean
    onReload: () => void
}) {
    if (!isVisible) return null
    return (
        <View
            testID="mail-list-full"
            role="alert"
            className="flex-row flex-wrap items-center justify-center gap-2 border-b border-border p-3"
        >
            <Text className="text-center text-sm text-muted-foreground">
                The app cannot load older mail now. New mail does not show in this list.
            </Text>
            <Button variant="outline" size="sm" onPress={onReload}>
                <ButtonText>Load the list again</ButtonText>
            </Button>
        </View>
    )
}
