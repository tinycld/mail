import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

export interface Focus {
    key: string
    index: number
}

interface MailSelectionState {
    /** The list that the selection and the focus are of. Another list starts with none. */
    list: string
    selected: string[]
    /** The row that the keys work on. */
    focus: Focus | null
    select: (list: string, selected: string[]) => void
    focusRow: (list: string, focus: Focus) => void
}

const empty = { list: '', selected: [] as string[], focus: null as Focus | null }

const of = (state: MailSelectionState, list: string) =>
    state.list === list ? state : { ...empty, list }

export const useMailSelectionStore = create<MailSelectionState>()(set => ({
    ...empty,
    select: (list, selected) => set(state => ({ list, selected, focus: of(state, list).focus })),
    focusRow: (list, focus) =>
        set(state => ({ list, focus, selected: of(state, list).selected })),
}))
resetOnUserChange(useMailSelectionStore)
