import { performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { markStates } from '../lib/mark-states'
import { useMailCollections } from './use-mail-collections'
import { useStableCallback } from './use-stable-callback'

const ON_SCREEN_MS = 2000
// The cards of one page open in turns that are close together
const GATHER_MS = 250

const subscribe = (change: () => void) => {
    const subscription = AppState.addEventListener('change', change)
    return () => subscription.remove()
}
// On web this is the tab: a hidden one does not show the message to anybody
const isActive = () => AppState.currentState !== 'background'

/**
 * Marks states as read, those of one moment in one write: a write for each card of a long thread changes the thread as
 * many times. `markStates` says what a failed write does. The function that it gives does not change.
 */
export function useMarkAsRead() {
    const { states } = useMailCollections()
    const write = (ids: string[]) =>
        performMutations(function* () {
            // A message can be removed before the write goes
            const here = ids.filter(id => states.has(id))
            if (here.length === 0) return
            yield states.update(here, drafts => {
                for (const draft of drafts) draft.seen = true
            })
        })
    const { mutate } = useMutation({ mutationFn: (ids: string[]) => markStates(ids, write) })
    const waiting = useRef<string[]>([])
    return useStableCallback((id: string) => {
        waiting.current.push(id)
        if (waiting.current.length > 1) return
        // Not ended with the screen: these messages had their two seconds
        setTimeout(() => mutate(waiting.current.splice(0)), GATHER_MS)
    })
}

/**
 * Marks a message as read after it was wanted for two seconds with the app in front. `isWanted` is true while its card is
 * on the screen with its text; when it leaves, the two seconds start again. One mount marks one time, so a message that
 * the person then marks as unread elsewhere stays unread. `mark` is the function of `useMarkAsRead`.
 */
export function useMarkRead(stateId: string, isWanted: boolean, mark: (id: string) => void) {
    const isInFront = useSyncExternalStore(subscribe, isActive, isActive)
    const isDone = useRef(false)
    useEffect(() => {
        if (!isWanted || !isInFront || isDone.current) return
        const timer = setTimeout(() => {
            isDone.current = true
            mark(stateId)
        }, ON_SCREEN_MS)
        return () => clearTimeout(timer)
    }, [isWanted, isInFront, stateId, mark])
}
