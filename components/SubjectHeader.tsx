import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useNavigateBack } from '@tinycld/core/client/lib/use-navigate-back'
import { Button } from '@tinycld/core/client/ui/button'
import { ArrowLeft } from 'lucide-react-native'
import { View } from 'react-native'

interface SubjectHeaderProps {
    /** Undefined while the row loads, and when the person reads no such row. */
    row: { subject?: string | null } | undefined
}

/** The top of the page of a thread or a draft: Back and the subject. */
export function SubjectHeader({ row }: SubjectHeaderProps) {
    const color = useThemeColor('foreground')
    const back = useNavigateBack(() => packageHref('mail'))
    return (
        <View className="flex-row items-center gap-2 p-3 md:px-6">
            <DocumentTitle pkg="Mail" title={row?.subject || undefined} />
            <Button variant="ghost" size="icon" accessibilityLabel="Back" onPress={back}>
                <ArrowLeft size={24} color={color} />
            </Button>
            <Subject row={row} />
        </View>
    )
}

function Subject({ row }: SubjectHeaderProps) {
    if (!row) return null
    return (
        <PageHeading className="min-w-0 shrink text-xl font-bold text-foreground md:text-2xl">
            {row.subject || '(no subject)'}
        </PageHeading>
    )
}
