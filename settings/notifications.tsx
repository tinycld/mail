import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Switch } from '@tinycld/core/client/ui/switch'
import { Text, View } from 'react-native'
import { useNewMailChoice } from '../hooks/use-new-mail-choice'

const LABEL = 'Only mail from known senders'

export default function NewMailNotifications() {
    const { isImportantOnly, setImportantOnly, isReady, isError, retry } = useNewMailChoice()
    return (
        <View className="gap-3">
            <View className="flex-row">
                <HelpIcon topic="mail:notifications" />
            </View>
            <View className="flex-row items-center gap-3">
                <View className="flex-1 gap-1">
                    <Text className="text-base text-foreground">{LABEL}</Text>
                    <Text className="text-sm text-muted-foreground">
                        Send no notification of mail from a person who is not in your contacts.
                    </Text>
                </View>
                <Switch
                    value={isImportantOnly}
                    onValueChange={setImportantOnly}
                    isDisabled={!isReady}
                    accessibilityLabel={LABEL}
                />
            </View>
            <LoadFailure isVisible={isError} onRetry={retry} />
        </View>
    )
}

function LoadFailure({ isVisible, onRetry }: { isVisible: boolean; onRetry: () => void }) {
    if (!isVisible) return null
    return (
        <View className="flex-row flex-wrap items-center gap-2">
            <Text className="text-sm text-destructive">Your choice did not load.</Text>
            <Button variant="outline" size="sm" onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}
