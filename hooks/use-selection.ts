import { useMailSelectionStore } from '../stores/mail-selection-store'

const NONE: string[] = []

/** The selected rows of a list. A row that left the list is no longer selected. */
export function useSelection(list: string, keys: string[]) {
    const kept = useMailSelectionStore(s => (s.list === list ? s.selected : NONE))
    const select = useMailSelectionStore(s => s.select)
    const unselect = useMailSelectionStore(s => s.unselect)
    const inList = new Set(keys)
    const selected = kept.filter(key => inList.has(key))
    const chosen = new Set(selected)
    return {
        selected,
        isSelecting: selected.length > 0,
        isAll: selected.length > 0 && selected.length === keys.length,
        has: (key: string) => chosen.has(key),
        toggle: (key: string) =>
            select(
                list,
                chosen.has(key) ? selected.filter(other => other !== key) : [...selected, key]
            ),
        toggleAll: () => select(list, selected.length === keys.length ? [] : keys),
        clear: () => select(list, []),
        /** Takes these rows out, and keeps each other one. */
        unselect: (gone: string[]) => unselect(list, gone),
    }
}
