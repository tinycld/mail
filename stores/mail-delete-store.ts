import { create } from '@tinycld/core/client/lib/store'

/** A delete for good that waits for the person to confirm it. */
export type PendingDelete =
    | { kind: 'messages'; ids: string[]; onDone?: () => void }
    | { kind: 'empty'; mailbox: string; folder: 'trash' | 'junk'; count: number }

interface MailDeleteState {
    pending: PendingDelete | null
    ask: (pending: PendingDelete) => void
    close: () => void
}

export const useMailDeleteStore = create<MailDeleteState>()(set => ({
    pending: null,
    ask: pending => set({ pending }),
    close: () => set({ pending: null }),
}))
