import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import type { Search } from '../lib/search-hits'
import { EMPTY_SEARCH, type SearchForm } from '../shared/search-form'

interface MailSearchState extends Search {
    show: (search: Search) => void
    /** Another search, which starts at its first page. */
    search: (form: SearchForm) => void
    more: () => void
}

// The address of the list page has the same search (`use-search-address`), so that Back and a reload keep it
export const useMailSearchStore = create<MailSearchState>()(set => ({
    form: EMPTY_SEARCH,
    pages: 1,
    show: ({ form, pages }) => set({ form, pages }),
    search: form =>
        set(now => (JSON.stringify(now.form) === JSON.stringify(form) ? now : { form, pages: 1 })),
    more: () => set(now => ({ pages: now.pages + 1 })),
}))
resetOnUserChange(useMailSearchStore)
