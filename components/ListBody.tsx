import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type ReactElement, type RefObject, useEffect } from 'react'
import { Text, View } from 'react-native'
import { useListPlace } from '../hooks/use-list-place'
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
    /** Names the view, so that Back finds the place in it again. */
    list: string
    rows: Row[]
    state: ListState
    emptyText: string
    /** `onOpen` is for the press that opens the page of the row. */
    renderRow: (row: Row, onOpen: () => void) => ReactElement
    /** How near the end the list asks for more, in heights of the list. */
    endThreshold?: number
    /** The row of the keys, or -1. */
    focusIndex: number
    /** Changes when a row must draw itself again with the same data. */
    drawn?: string
}

export function ListBody<Row extends { id: string }>({
    list,
    rows,
    state,
    emptyText,
    renderRow,
    endThreshold = 1,
    focusIndex,
    drawn,
}: ListBodyProps<Row>) {
    const place = useListPlace(list, rows, state)
    useShowFocus(place.ref, focusIndex)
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
        if (state.hasMore && !state.isNextFailed) state.loadMore()
    }
    return (
        <View className="min-h-0 flex-1">
            <FlashList
                ref={place.ref}
                onLoad={place.onLoad}
                data={rows}
                extraData={drawn}
                keyExtractor={row => row.id}
                onEndReached={loadNextPage}
                onEndReachedThreshold={endThreshold}
                ListFooterComponent={<ListFooter state={state} />}
                renderItem={({ item, index }) => renderRow(item, () => place.keep(item.id, index))}
            />
        </View>
    )
}

/** Scrolls to the row that the keys moved to, when it is outside the view. */
function useShowFocus<Row>(ref: RefObject<FlashListRef<Row> | null>, index: number) {
    useEffect(() => {
        const list = ref.current
        if (!list || index < 0) return
        const { startIndex, endIndex } = list.computeVisibleIndices()
        if (index > startIndex && index < endIndex) return
        void list.scrollToIndex({ index, animated: false, viewPosition: 0.5 })
    }, [ref, index])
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
