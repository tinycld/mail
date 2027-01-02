import { useFocusEffect } from 'one'
import { BackHandler, Platform } from 'react-native'

/**
 * Android: Back ends a selection, and the next Back does what it did before. Only while the page of the list is the one
 * that shows: a list below another page must not answer. A menu that opens over the selection asks for Back later, so
 * it answers first. iOS has the Cancel button, and the web has Escape.
 */
export function useBackEndsSelection(isSelecting: boolean, clear: () => void) {
    // `one` runs the effect again only for these values, so pass each one that it reads
    useFocusEffect(() => {
        if (Platform.OS !== 'android' || !isSelecting) return
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            clear()
            return true
        })
        return () => subscription.remove()
    }, [isSelecting, clear])
}
