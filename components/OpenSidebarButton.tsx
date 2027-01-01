import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button } from '@tinycld/core/client/ui/button'
import { PanelLeft } from 'lucide-react-native'

/** On a phone, the sidebar is a drawer that this button opens. */
export function OpenSidebarButton({ isVisible }: { isVisible: boolean }) {
    const setDrawerOpen = useWorkspaceStore(s => s.setDrawerOpen)
    const color = useThemeColor('foreground')
    if (!isVisible) return null
    return (
        <Button
            variant="ghost"
            size="icon"
            accessibilityLabel="Open sidebar"
            onPress={() => setDrawerOpen(true)}
        >
            <PanelLeft size={18} color={color} />
        </Button>
    )
}
