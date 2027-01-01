// The one large action that runs now. It is not state of a screen: the action goes on when the person changes the page

import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import type { Job } from '../lib/action-failure'
import type { Stopped } from '../lib/change-states'

/** A stopped action whose connection is closed: the next one of the same person shows it. */
export interface Kept {
    userId: string
    job: Job
    stopped: Stopped
}

interface MailActionState {
    kept: Kept | null
    /** The threads of the large action; null when none runs. */
    running: ReadonlySet<string> | null
    /**
     * True when an action on `threads` must wait: the large action works on one of them, or the new one is large too.
     */
    mustWait: (threads: readonly string[], isLarge: boolean) => boolean
    start: (threads: readonly string[]) => void
    end: () => void
}

export const useMailActionStore = create<MailActionState>()((set, get) => ({
    running: null,
    kept: null,
    mustWait: (threads, isLarge) => {
        const { running } = get()
        return running !== null && (isLarge || threads.some(thread => running.has(thread)))
    },
    start: threads => set({ running: new Set(threads) }),
    end: () => set({ running: null }),
}))

resetOnUserChange(useMailActionStore)

export const keptStopped = (kept: Kept) => useMailActionStore.setState({ kept })
