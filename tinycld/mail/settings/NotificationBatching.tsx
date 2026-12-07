import { choiceA11y } from '@tinycld/core/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/lib/use-app-theme'
import { useUserPreference } from '@tinycld/core/lib/use-user-preference'
import { Pressable, Text, View } from 'react-native'

// Shown under "New messages" in Settings → Notifications while that type is on
// (manifest notificationTypes[].settings). server/notify_batcher.go reads the
// same preference (app 'notifications', key 'mail_notify_mode').

export type MailNotifyMode = 'batched' | 'important_only'

const MODE_OPTIONS: { value: MailNotifyMode; label: string; description: string }[] = [
    {
        value: 'batched',
        label: 'All messages (batched)',
        description: 'Notify for all incoming messages, batched every 2 minutes',
    },
    {
        value: 'important_only',
        label: 'Important only',
        description: 'Only notify for messages from your contacts',
    },
]

export default function NotificationBatching() {
    const [mode, setMode] = useUserPreference<MailNotifyMode>(
        'notifications',
        'mail_notify_mode',
        'batched'
    )
    const options = MODE_OPTIONS.map(opt => (
        <ModeOption
            key={opt.value}
            label={opt.label}
            description={opt.description}
            isSelected={mode === opt.value}
            onSelect={() => setMode(opt.value)}
        />
    ))

    return (
        <View
            className="gap-1 ml-2"
            testID="mail-notify-mode"
            accessibilityRole="radiogroup"
            accessibilityLabel={GROUP_LABEL}
        >
            {options}
        </View>
    )
}

const GROUP_LABEL = 'Which new messages notify you'

function ModeOption({
    label,
    description,
    isSelected,
    onSelect,
}: {
    label: string
    description: string
    isSelected: boolean
    onSelect: () => void
}) {
    const ringClass = isSelected ? 'border-primary' : 'border-muted-foreground'
    return (
        <Pressable
            onPress={onSelect}
            className="flex-row items-center py-1.5 gap-2"
            {...choiceA11y('radio', isSelected)}
            accessibilityLabel={label}
        >
            <View
                className={`w-4 h-4 rounded-full border-2 items-center justify-center ${ringClass}`}
            >
                <RadioDot isVisible={isSelected} />
            </View>
            <View>
                <Text className="text-foreground text-sm">{label}</Text>
                <Text className="text-muted-foreground text-xs">{description}</Text>
            </View>
        </Pressable>
    )
}

function RadioDot({ isVisible }: { isVisible: boolean }) {
    const primaryColor = useThemeColor('primary')
    if (!isVisible) return null
    return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: primaryColor }} />
}
