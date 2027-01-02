import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import type { Erasable } from '../lib/delete-forever'

/** A delete for good that waits for the person to confirm it. */
export type PendingDelete =
    | { kind: 'messages'; messages: Erasable[]; onDone?: () => void }
    | { kind: 'empty'; mailbox: string; folder: 'trash' | 'junk'; count: number }

interface MailDeleteState {
    pending: PendingDelete | null
    ask: (pending: PendingDelete) => void
    close: () => void
    /** The question for the run that the person confirmed: a second press gets null. */
    take: () => PendingDelete | null
}

export const useMailDeleteStore = create<MailDeleteState>()((set, get) => ({
    pending: null,
    ask: pending => set({ pending }),
    close: () => set({ pending: null }),
    take: () => {
        const { pending } = get()
        set({ pending: null })
        return pending
    },
}))
// A question that waits has message ids of the person
resetOnUserChange(useMailDeleteStore)
