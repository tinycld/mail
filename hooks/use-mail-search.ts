// The results of the search of the screen. A hit is a message of `mailproto`; the server gives only those that the
// person reads. The folder of a hit is in its state rows, so a folder filter runs here, on the window of the search.
import { inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useRef, useState } from 'react'
import { MOST_IN_LIST } from '../lib/list-scope'
import {
    folderLabel,
    HITS_PAGE,
    inFolder,
    joinParts,
    MOST_PAGES,
    searchFailure,
    searchNote,
    snippetOf,
} from '../lib/search-hits'
import type { SpecialFolder, ViewFolder } from '../lib/thread-view'
import { filterPlan, type SearchForm, searchFormSchema, searchPlan } from '../shared/search-form'
import { useMailSearchStore } from '../stores/mail-search-store'
import { useFilterHits } from './use-filter-hits'
import { useMailCollections } from './use-mail-collections'
import { useMailboxes } from './use-mailboxes'
import { useSearchSources } from './use-search-sources'

/** Why a search sends nothing. */
function hintOf(form: SearchForm) {
    const issue = searchFormSchema.safeParse(form).error?.issues[0]
    if (issue) return issue.message
    if (searchPlan(form).some(part => part.letter)) return 'Type 2 or more letters or numbers.'
    const typed = [form.q, form.from, form.to, form.subject, form.body]
    // A form with no text is a list of its filters, and has no hint
    return typed.some(text => text.trim()) ? 'Enter letters or numbers.' : null
}

/** The state rows of the hits, by message. */
function useHitStates(ids: string[]) {
    const { states } = useMailCollections()
    // A list of no id still names one, so that the query reads no row
    const wanted = ids.length > 0 ? ids.toSorted() : ['']
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['mail-search-states', wanted.join(' ')],
        query: q => q.from({ state: states }).where(({ state }) => inArray(state.message, wanted)),
    })
    return {
        byMessage: new Map((data ?? []).map(state => [state.message, state])),
        isReady,
        isError: isLoadingError || isCrashed,
    }
}

function useHits() {
    const form = useMailSearchStore(s => s.form)
    const pages = useMailSearchStore(s => s.pages)
    const [attempt, setAttempt] = useState(0)
    const limit = pages * HITS_PAGE
    const parts = searchPlan(form)
    const sent = parts.filter(part => part.text)
    const found = useSearchSources(parts, limit, attempt)
    const filter = filterPlan(form)
    const listed = useFilterHits(filter, limit)
    const searched = joinParts(
        parts.map(part => ({
            part,
            rows: part.text ? (found[sent.indexOf(part)]?.rows ?? []) : undefined,
        })),
        limit
    )
    const joined = filter ? listed : searched
    const states = useHitStates(joined.hits.map(hit => hit.id))
    const { list, folderOf } = useMailboxes()
    const specialOf = new Map(
        list.flatMap(box =>
            Object.entries(box.folders).map(([kind, id]) => [id, kind as SpecialFolder] as const)
        )
    )
    const labels = new Map(list.map(box => [box.id, box.label]))
    const rows = inFolder(joined.hits, form.folder, states.byMessage, specialOf).map(hit => {
        const state = states.byMessage.get(hit.id)
        const isOwnText = hit.direction !== 'in'
        // The actions of the page of the thread change the messages of this folder
        const opensIn: ViewFolder = (state && specialOf.get(state.folder)) || 'all'
        return {
            id: hit.id,
            thread: hit.thread,
            isDraft: hit.direction === 'draft',
            who: isOwnText
                ? `To: ${hit.to_text || 'No recipient'}`
                : hit.from_name || hit.from_address || '',
            subject: hit.subject ?? '',
            snippet: snippetOf(hit),
            receivedAt: hit.received_at,
            isUnread: state ? !state.seen : false,
            isStarred: state?.flagged ?? false,
            hasAttachments: hit.has_attachments,
            mailbox: list.length > 1 ? (labels.get(hit.mailbox) ?? null) : null,
            folder: folderLabel(state ? folderOf.get(state.folder) : undefined),
            opensIn,
        }
    })
    const failure = found.find(each => each.failure)?.failure
    // A folder alone is read by the query itself; with the attachment filter, the device reads its window
    const isWindowNarrowed = filter
        ? Boolean(filter.folder && filter.where.hasFiles)
        : Boolean(form.folder) || sent.length > 1 || parts.some(part => part.letter)
    return {
        form,
        rows,
        sent,
        limit,
        pages,
        isFull: joined.isFull,
        isNarrowed: isWindowNarrowed,
        isListed: Boolean(filter),
        isReady: found.every(each => each.isReady) && listed.isReady && states.isReady,
        failure: failure ?? listed.failure ?? (states.isError ? 'unknown' : null),
        isCut: listed.isCut,
        retry: () => {
            setAttempt(now => now + 1)
            if (filter) listed.retry()
        },
    }
}

export type SearchHit = ReturnType<typeof useHits>['rows'][number]

export function useMailSearch() {
    const more = useMailSearchStore(s => s.more)
    const hits = useHits()
    // The rows of before stay until the new ones are all in: for a new mail that matches, and for more hits
    const shown = useRef<{ form: SearchForm; rows: SearchHit[]; note: string | null } | null>(null)
    const canShowMore = hits.isFull && hits.pages < MOST_PAGES
    const note = searchNote({
        count: hits.rows.length,
        limit: hits.limit,
        isFull: hits.isFull,
        isNarrowed: hits.isNarrowed,
        labels: hits.sent.map(part => part.label),
        isLast: !canShowMore,
        isListed: hits.isListed,
    })
    // A search that ended takes its rows with it: the person can have lost the mail
    if (hits.failure) shown.current = null
    else if (hits.isReady) shown.current = { form: hits.form, rows: hits.rows, note }
    const held = shown.current?.form === hits.form ? shown.current : null
    return {
        // The same words as the list of threads
        cut: hits.isCut ? `This list has only ${MOST_IN_LIST} of your mailboxes.` : null,
        hint: hits.sent.length === 0 && !hits.isListed ? hintOf(hits.form) : null,
        errorText: hits.failure ? searchFailure(hits.failure) : null,
        retry: hits.retry,
        rows: held?.rows ?? [],
        note: held?.note,
        isLoading: !held && !hits.failure,
        isFull: hits.isFull,
        canShowMore,
        more,
    }
}
