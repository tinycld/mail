import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

export interface ListPlace {
    /** The list that the place is of. */
    list: string
    /** The row that the person opened, and where it was. */
    row: string
    index: number
}

interface MailPlaceState {
    place: ListPlace | null
    keep: (place: ListPlace) => void
    forget: () => void
}

// The page of a thread takes the place of the list on web, so the list cannot keep its own scroll position
export const useMailPlaceStore = create<MailPlaceState>()(set => ({
    place: null,
    keep: place => set({ place }),
    forget: () => set({ place: null }),
}))
resetOnUserChange(useMailPlaceStore)
