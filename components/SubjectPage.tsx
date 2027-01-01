import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button } from '@tinycld/core/client/ui/button'
import { ArrowLeft } from 'lucide-react-native'
import type { Href } from 'one'
import { View } from 'react-native'

interface SubjectPageProps {
    /** Undefined while the row loads, and when the person reads no such row. */
    row: { subject?: string | null } | undefined
    isReady: boolean
}

/** The page of one thread or draft. It shows the subject only. */
export function SubjectPage({ row, isReady }: SubjectPageProps) {
    const color = useThemeColor('foreground')
    const back = () => openPage(packageHref('mail') as Href, { action: 'navigate' })
    return (
        <View className="flex-1 bg-background p-3 md:px-6">
            <DocumentTitle pkg="Mail" title={row?.subject || undefined} />
            <View className="flex-row items-center gap-2">
                <Button variant="ghost" size="icon" accessibilityLabel="Back" onPress={back}>
                    <ArrowLeft size={24} color={color} />
                </Button>
                <Subject row={row} />
            </View>
            <Missing isVisible={!row} isReady={isReady} />
        </View>
    )
}

function Subject({ row }: Pick<SubjectPageProps, 'row'>) {
    if (!row) return null
    return (
        <PageHeading className="min-w-0 shrink text-xl font-bold text-foreground md:text-2xl">
            {row.subject || '(no subject)'}
        </PageHeading>
    )
}

function Missing({ isVisible, isReady }: { isVisible: boolean; isReady: boolean }) {
    if (!isVisible) return null
    if (!isReady) return <PageLoading />
    return <EmptyState message="This message is not here." />
}
