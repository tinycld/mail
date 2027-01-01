// The messages of the actions on threads. The app draws them above each page and a screen reader says them

import { type Toast, useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { type ActionVerb, progressText } from './action-texts'

const UNDO_MS = 8000
const FAILURE_MS = 8000
/** A message with "Try again" stays long enough to read the counts and to choose. */
const RETRY_MS = 60_000
/** The progress stays until the action ends, which removes it. */
const PROGRESS_MS = 600_000

type Action = NonNullable<Toast['action']>

const add = (toast: Omit<Toast, 'id'>) => useToastStore.getState().addToast(toast)

function remove(isIt: (toast: Toast) => boolean) {
    const { toasts, removeToast } = useToastStore.getState()
    for (const toast of toasts.filter(isIt)) removeToast(toast.id)
}

export const showError = (title: string) => add({ title, variant: 'error', duration: FAILURE_MS })

export const showNotice = (title: string) => add({ title, variant: 'info', duration: FAILURE_MS })

export const showWait = () => showNotice('Wait until the running action ends.')

/** One message that shows the latest counts. `end` takes it away. */
export function progressToast(verb: ActionVerb) {
    let shown: string | null = null
    const end = () => {
        remove(toast => toast.title === shown)
        shown = null
    }
    const show = (done: number, total: number) => {
        end()
        shown = progressText(verb, done, total)
        add({ title: shown, variant: 'info', duration: PROGRESS_MS })
    }
    return { show, end }
}

/**
 * A message with one button. `press` gives false when it cannot run now, and the message stays. The result takes the
 * message away.
 */
function offer(toast: Omit<Toast, 'id' | 'action'>, label: string, press: () => boolean) {
    const action: Action = {
        label,
        onPress: () => {
            if (press()) take()
        },
    }
    const take = () => remove(shown => shown.action === action)
    add({ ...toast, action })
    return take
}

/** `besideRetry`: the Undo of a stopped action stays as long as its "Try again". */
export const offerUndo = (title: string, undo: () => boolean, besideRetry = false) =>
    offer({ title, variant: 'success', duration: besideRetry ? RETRY_MS : UNDO_MS }, 'Undo', undo)

export const offerRetry = (title: string, retry: () => boolean) =>
    offer({ title, variant: 'error', duration: RETRY_MS }, 'Try again', retry)
