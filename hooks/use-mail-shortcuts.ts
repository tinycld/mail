import { useShortcutScope } from '@tinycld/core/client/lib/shortcuts'
import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts/use-register'
import { useMemo, useRef } from 'react'
import type { ActionId } from '../lib/thread-action-list'
import { useMailSelectionStore } from '../stores/mail-selection-store'

/** A key of the mail screens. A key whose `run` is null does nothing, and the press stays with what has the focus. */
interface Key {
    id: string
    keys: string
    description: string
    run: (() => void) | null
}

function useKeys(scope: 'list' | 'thread', keys: Key[]) {
    const latest = useRef(keys)
    latest.current = keys
    const owner = useShortcutScope(scope)
    const shape = keys.map(key => `${key.id} ${key.keys}`).join('\n')
    // biome and React both read `shape`: the list registers again only when the keys change, and each press reads the
    // newest handler
    const shortcuts = useMemo<Shortcut[]>(
        () =>
            shape.split('\n').map(line => {
                const [id] = line.split(' ')
                const find = () => latest.current.find(key => key.id === id)
                const first = find()
                return {
                    id: first?.id ?? line,
                    keys: first?.keys ?? '',
                    description: first?.description ?? '',
                    scope,
                    group: 'Mail',
                    when: () => !!find()?.run,
                    run: () => find()?.run?.(),
                }
            }),
        [shape, scope]
    )
    useRegisterShortcuts(shortcuts, owner)
}

// The keys of the actions, and the actions that each one runs. The first one that the view offers wins
const ACTION_KEYS: { keys: string; description: string; actions: ActionId[] }[] = [
    { keys: 'e', description: 'Archive', actions: ['archive'] },
    { keys: 'Shift+#', description: 'Move to trash', actions: ['trash'] },
    { keys: 's', description: 'Add or remove the star', actions: ['star', 'unstar'] },
    // Not the button of the view, which can offer "read"
    { keys: 'u', description: 'Mark as unread', actions: ['unread', 'read'] },
]

/** Null `act`: the person must not write, so these keys are not there. */
function actionKeys(
    scope: string,
    offered: ActionId[],
    act: ((id: ActionId) => void) | null
): Key[] {
    if (!act) return []
    return ACTION_KEYS.map(({ keys, description, actions }) => {
        const id = keys === 'u' ? 'unread' : actions.find(action => offered.includes(action))
        return {
            id: `mail.${scope}.${keys}`,
            keys,
            description,
            run: id ? () => act(id) : null,
        }
    })
}

interface ListShortcuts {
    list: string
    /** The keys of the rows of the list, in their order. */
    rows: string[]
    open: (index: number) => void
    /** Null in a list with no selection. */
    select: { toggle: (key: string) => void; clear: () => void; isSelecting: boolean } | null
    actions: ActionId[]
    /** Runs an action on the selected rows, or else on the row of the focus. */
    act: ((id: ActionId) => void) | null
}

/** The row that the keys work on, or -1. A row that left the list gives its place to the next one. */
export function useFocusedIndex(list: string, rows: string[]) {
    const focus = useMailSelectionStore(s => (s.list === list ? s.focus : null))
    if (!focus) return -1
    const index = rows.indexOf(focus.key)
    return index >= 0 ? index : Math.min(focus.index, rows.length - 1)
}

export function useListShortcuts({ list, rows, open, select, actions, act }: ListShortcuts) {
    const focused = useFocusedIndex(list, rows)
    const focusRow = useMailSelectionStore(s => s.focusRow)
    const moveTo = (index: number) => {
        const key = rows[index]
        if (key !== undefined) focusRow(list, { key, index })
    }
    const current = rows[focused]
    const hasRow = current !== undefined
    const openCurrent = hasRow ? () => open(focused) : null
    const hasTarget = hasRow || !!select?.isSelecting
    useKeys('list', [
        {
            id: 'mail.list.next',
            keys: 'j',
            description: 'Next conversation',
            run: () => moveTo(Math.min(focused + 1, rows.length - 1)),
        },
        {
            id: 'mail.list.previous',
            keys: 'k',
            description: 'Previous conversation',
            run: () => moveTo(Math.max(focused - 1, 0)),
        },
        { id: 'mail.list.open', keys: 'Enter', description: 'Open conversation', run: openCurrent },
        { id: 'mail.list.open-o', keys: 'o', description: 'Open conversation', run: openCurrent },
        ...(select
            ? [
                  {
                      id: 'mail.list.select',
                      keys: 'x',
                      description: 'Select conversation',
                      run: hasRow ? () => select.toggle(current) : null,
                  },
                  {
                      id: 'mail.list.clear',
                      keys: 'Escape',
                      description: 'Clear the selection',
                      run: select.isSelecting ? select.clear : null,
                  },
              ]
            : []),
        ...actionKeys('list', actions, hasTarget ? act : null),
    ])
}

export function useThreadShortcuts(
    actions: ActionId[],
    act: ((id: ActionId) => void) | null,
    back: () => void
) {
    useKeys('thread', [
        { id: 'mail.thread.back', keys: 'Escape', description: 'Back to the list', run: back },
        ...actionKeys('thread', actions, act),
    ])
}
