import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Keyboard, Text, View } from 'react-native'
import { type SearchHit, useMailSearch } from '../hooks/use-mail-search'
import { openDraft, openThread } from '../lib/mail-href'
import { paramsOfSearch, type SnippetPiece } from '../lib/search-hits'
import { useMailSearchStore } from '../stores/mail-search-store'
import { ListBody, type ListState } from './ListBody'
import { MailRow } from './MailRow'

// Each hit comes with the rows of the search, so the list has no pages of its own
const ALL_HERE: ListState = {
    isReady: true,
    isError: false,
    hasMore: false,
    isStopped: false,
    isLoadingMore: false,
    isNextFailed: false,
    loadMore: () => {},
    retry: () => {},
    isStale: false,
    reloadStale: () => {},
    rebuild: () => {},
}

export function SearchResults() {
    const search = useMailSearch()
    if (search.hint) return <EmptyState message={search.hint} />
    if (search.errorText) {
        return (
            <EmptyState
                message={search.errorText}
                action={{ label: 'Try again', onPress: search.retry }}
            />
        )
    }
    if (search.isLoading) return <PageLoading />
    return (
        <View className="min-h-0 flex-1">
            <Line text={search.cut} />
            <Window search={search} />
            <Hits rows={search.rows} isFull={search.isFull} />
        </View>
    )
}

function Line({ text }: { text?: string | null }) {
    if (!text) return null
    return <Text className="px-3 pb-2 text-sm text-muted-foreground md:px-6">{text}</Text>
}

/** What the search read, and the way to read more. */
function Window({ search }: { search: ReturnType<typeof useMailSearch> }) {
    return (
        <View className="flex-row flex-wrap items-center gap-x-2">
            <Line text={search.note} />
            <More isVisible={search.canShowMore} onPress={search.more} />
        </View>
    )
}

function More({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    if (!isVisible) return null
    return (
        <View className="px-3 pb-2 md:px-6">
            <Button variant="outline" size="sm" onPress={onPress}>
                <ButtonText>Show more hits</ButtonText>
            </Button>
        </View>
    )
}

function Hits({ rows, isFull }: { rows: SearchHit[]; isFull: boolean }) {
    const form = useMailSearchStore(s => s.form)
    // With a full window, older mail can match: the note says so, and "no mail" would be wrong
    if (rows.length === 0 && isFull) return null
    const renderRow = (hit: SearchHit, onOpen: () => void) => (
        <MailRow
            who={hit.who}
            subject={hit.subject}
            snippet={<Snippet pieces={hit.snippet} />}
            receivedAt={hit.receivedAt}
            isUnread={hit.isUnread}
            isStarred={hit.isStarred}
            hasAttachments={hit.hasAttachments}
            messages={1}
            mailbox={hit.mailbox}
            folder={hit.folder}
            onPress={() => {
                // iOS gives the focus back to the search box at a Back, with its keyboard over the results
                Keyboard.dismiss()
                onOpen()
                if (hit.isDraft || !hit.thread) return openDraft(hit.id)
                openThread(hit.thread, hit.opensIn, hit.id)
            }}
        />
    )
    return (
        <ListBody
            list={`search:${JSON.stringify(paramsOfSearch({ form, pages: 1 }))}`}
            rows={rows}
            state={ALL_HERE}
            emptyText="No mail found."
            renderRow={renderRow}
            // The keys of the list of threads are not there on a search
            focusIndex={-1}
        />
    )
}

// Plain texts of the server, never markup
function Snippet({ pieces }: { pieces: SnippetPiece[] }) {
    const texts = pieces.map(piece => (
        <Text key={piece.key} className={piece.isHit ? 'font-bold text-foreground' : undefined}>
            {piece.text}
        </Text>
    ))
    return <>{texts}</>
}
