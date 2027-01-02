import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { ScrollView, Text, View } from 'react-native'
import { SubjectHeader } from './SubjectHeader'

interface SubjectPageProps {
    /** Undefined while the row loads, and when the person reads no such row. */
    row: { subject?: string | null; to_text?: string | null; body_text?: string | null } | undefined
    isReady: boolean
}

/** The page of a draft, as text only: the app has no editor for it yet. */
export function SubjectPage({ row, isReady }: SubjectPageProps) {
    return (
        <View className="flex-1 bg-background">
            <SubjectHeader row={row} />
            <DraftText row={row} />
            <Missing isVisible={!row} isReady={isReady} />
        </View>
    )
}

function DraftText({ row }: Pick<SubjectPageProps, 'row'>) {
    if (!row) return null
    return (
        <ScrollView
            className="flex-1"
            contentContainerClassName="gap-2 p-3 md:px-6"
            keyboardShouldPersistTaps="handled"
        >
            <To value={row.to_text} />
            <Text selectable className="text-sm text-foreground">
                {row.body_text}
            </Text>
        </ScrollView>
    )
}

function To({ value }: { value?: string | null }) {
    if (!value) return null
    return <Text className="text-xs text-muted-foreground">To: {value}</Text>
}

function Missing({ isVisible, isReady }: { isVisible: boolean; isReady: boolean }) {
    if (!isVisible) return null
    if (!isReady) return <PageLoading />
    return <EmptyState message="This message is not here." />
}
