import type { ReactNode } from 'react'
import { useSearchAddress } from '../hooks/use-search-address'
import { isSearchOn } from '../shared/search-form'
import { useMailSearchStore } from '../stores/mail-search-store'
import { MailSearchBar } from './MailSearchBar'
import { SearchResults } from './SearchResults'

interface MailSearchProps {
    /** The parameters of the list page. */
    params: Record<string, string | undefined>
    /** The list of the view, which a search takes the place of. */
    children: ReactNode
}

export function MailSearch({ params, children }: MailSearchProps) {
    useSearchAddress(params)
    const isOn = useMailSearchStore(s => isSearchOn(s.form))
    return (
        <>
            <MailSearchBar />
            <Shown isSearch={isOn}>{children}</Shown>
        </>
    )
}

function Shown({ isSearch, children }: { isSearch: boolean; children: ReactNode }) {
    return isSearch ? <SearchResults /> : children
}
