import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useTouchTarget } from '@tinycld/core/client/lib/use-touch-target'
import { Square, SquareCheck, SquareMinus } from 'lucide-react-native'
import { Pressable } from 'react-native'

interface SelectBoxProps {
    label: string
    isChecked: boolean | 'mixed'
    onPress: () => void
}

export function SelectBox({ label, isChecked, onPress }: SelectBoxProps) {
    const muted = useThemeColor('muted-foreground')
    const primary = useThemeColor('primary')
    const touchTarget = useTouchTarget()
    const Icon = isChecked === 'mixed' ? SquareMinus : isChecked ? SquareCheck : Square
    return (
        <Pressable
            {...choiceA11y('checkbox', isChecked)}
            accessibilityLabel={label}
            onPress={onPress}
            className={`items-center justify-center p-2 web:focus-visible:ring-2 web:focus-visible:ring-ring ${touchTarget}`}
        >
            <Icon size={18} color={isChecked ? primary : muted} />
        </Pressable>
    )
}
