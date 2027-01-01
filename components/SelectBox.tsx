import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useTouchTarget } from '@tinycld/core/client/lib/use-touch-target'
import { PressableChoice } from '@tinycld/core/client/ui/choice'
import { Square, SquareCheck, SquareMinus } from 'lucide-react-native'

interface SelectBoxProps {
    label: string
    isChecked: boolean | 'mixed'
    onPress: () => void
}

export function SelectBox({ label, isChecked, onPress }: SelectBoxProps) {
    const muted = useThemeColor('muted-foreground')
    const primary = useThemeColor('primary')
    const touchTarget = useTouchTarget()
    return (
        <PressableChoice
            kind="checkbox"
            isChecked={isChecked}
            accessibilityLabel={label}
            onPress={onPress}
            className={`items-center justify-center p-2 ${touchTarget}`}
        >
            <BoxIcon isChecked={isChecked} color={isChecked ? primary : muted} />
        </PressableChoice>
    )
}

function BoxIcon({ isChecked, color }: { isChecked: boolean | 'mixed'; color: string }) {
    if (isChecked === 'mixed') return <SquareMinus size={18} color={color} />
    const Icon = isChecked ? SquareCheck : Square
    return <Icon size={18} color={color} />
}
