import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

interface ListNoticeProps {
    /** A first load or a later page of this list was refused. */
    isFull: boolean
    /** The server ended a subscription of a collection that the list reads. */
    isStale: boolean
    /** Builds this list again, from its first page. */
    onRebuild: () => void
    /** Reads the collections of the list again. */
    onReload: () => void
}

const FULL = {
    id: 'mail-list-full',
    text: 'The app cannot load older mail now. New mail may be missing. Load the list again, or use search to find older mail.',
}
const STALE = { id: 'mail-list-stale', text: 'New mail may be missing. Load the list again.' }

/**
 * Says above a list that it can be short of mail. The client does not tell how many subscriptions it holds, so nothing
 * can stop before a refusal.
 */
export function ListNotice({ isFull, isStale, onRebuild, onReload }: ListNoticeProps) {
    if (!isFull && !isStale) return null
    const { id, text } = isFull ? FULL : STALE
    return (
        <View
            testID={id}
            role="alert"
            className="flex-row flex-wrap items-center justify-center gap-2 border-b border-border p-3"
        >
            <Text className="text-center text-sm text-muted-foreground">{text}</Text>
            <Button variant="outline" size="sm" onPress={isFull ? onRebuild : onReload}>
                <ButtonText>Load the list again</ButtonText>
            </Button>
        </View>
    )
}
