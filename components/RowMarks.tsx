import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Paperclip, Star } from 'lucide-react-native'
import { View } from 'react-native'

// Each mark has a name, so a screen reader says what it means

export function UnreadMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return <View className="w-2" />
    return (
        <View
            accessibilityRole="image"
            accessibilityLabel="Unread"
            className="h-2 w-2 rounded-full bg-primary"
        />
    )
}

export function StarMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('warning')
    if (!isVisible) return null
    return (
        <View accessibilityRole="image" accessibilityLabel="Starred">
            <Star size={14} color={color} fill={color} />
        </View>
    )
}

export function AttachmentMark({ isVisible }: { isVisible: boolean }) {
    const color = useThemeColor('muted-foreground')
    if (!isVisible) return null
    return (
        <View accessibilityRole="image" accessibilityLabel="Has attachments">
            <Paperclip size={14} color={color} />
        </View>
    )
}
