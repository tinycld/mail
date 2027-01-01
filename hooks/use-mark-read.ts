import { mutation, useMutation } from '@tinycld/core/client/lib/mutations'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { useMailCollections } from './use-mail-collections'

const ON_SCREEN_MS = 2000

const subscribe = (change: () => void) => {
    const subscription = AppState.addEventListener('change', change)
    return () => subscription.remove()
}
// On web this is the tab: a hidden one does not show the message to anybody
const isActive = () => AppState.currentState !== 'background'

/**
 * Marks a message as read after it was open for two seconds with the app in front. One mount marks one time, so a
 * message that the person then marks as unread elsewhere stays unread.
 */
export function useMarkRead(stateId: string, isWanted: boolean) {
    const { states } = useMailCollections()
    const { mutate } = useMutation({
        mutationFn: mutation(function* (id: string) {
            yield states.update(id, draft => {
                draft.seen = true
            })
        }),
    })
    const isInFront = useSyncExternalStore(subscribe, isActive, isActive)
    const isDone = useRef(false)
    useEffect(() => {
        if (!isWanted || !isInFront || isDone.current) return
        const timer = setTimeout(() => {
            isDone.current = true
            mutate(stateId)
        }, ON_SCREEN_MS)
        return () => clearTimeout(timer)
    }, [isWanted, isInFront, stateId, mutate])
}
