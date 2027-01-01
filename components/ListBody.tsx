import { FlashList } from '@shopify/flash-list'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import type { ReactElement } from 'react'
import { Text, View } from 'react-native'
import { FEW_THREADS } from '../lib/list-step'

export interface ListState {
    isReady: boolean
    isError: boolean
    hasMore: boolean
    isStopped: boolean
    isLoadingMore: boolean
    isNextFailed: boolean
    loadMore: () => void
    retry: () => void
}

interface ListBodyProps<Row> {
    rows: Row[]
    state: ListState
    emptyText: string
    renderRow: (row: Row) => ReactElement
    /** How near the end the list asks for more, in heights of the list. */
    endThreshold?: number
}

export function ListBody<Row extends { id: string }>({
    rows,
    state,
    emptyText,
    renderRow,
    endThreshold = 1,
}: ListBodyProps<Row>) {
    if (state.isError) {
        return (
            <EmptyState
                message="Your mail did not load."
                action={{ label: 'Try again', onPress: state.retry }}
            />
        )
    }
    if (!state.isReady) return <PageLoading />
    if (rows.length === 0 && !state.hasMore) return <EmptyState message={emptyText} />
    const loadNextPage = () => {
        // A failed page waits for the person
        // A list of few rows says that its end is reached at once, before or after its first step, as the timing has
        // it. Such a list reads more only at the press of its button
        if (state.hasMore && !state.isNextFailed && rows.length >= FEW_THREADS) state.loadMore()
    }
    return (
        <View className="min-h-0 flex-1">
            <FlashList
                data={rows}
                keyExtractor={row => row.id}
                onEndReached={loadNextPage}
                onEndReachedThreshold={endThreshold}
                ListFooterComponent={<ListFooter state={state} />}
                renderItem={({ item }) => renderRow(item)}
            />
        </View>
    )
}

// With long threads, a page can show too few rows to scroll, so the next one also has a button
function ListFooter({ state }: { state: ListState }) {
    if (state.isStopped) {
        return (
            <Text className="p-3 text-center text-sm text-muted-foreground">
                Use search or a filter to see older mail
            </Text>
        )
    }
    if (!state.hasMore) return null
    return (
        <View className="flex-row flex-wrap items-center justify-center gap-2 py-3">
            <FailedText isVisible={state.isNextFailed} />
            <Button
                variant="outline"
                size="sm"
                isDisabled={state.isLoadingMore}
                onPress={state.loadMore}
            >
                <ButtonText>{state.isNextFailed ? 'Try again' : 'Show older mail'}</ButtonText>
            </Button>
        </View>
    )
}

function FailedText({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">Older mail did not load.</Text>
}
