import { create } from '@tinycld/core/client/lib/store'

interface MailNoticeState {
    /** The last address had a mailbox that the person does not read. It is said until the next choice of a view. */
    isMailboxLost: boolean
    setMailboxLost: (isLost: boolean) => void
}

export const useMailNoticeStore = create<MailNoticeState>()(set => ({
    isMailboxLost: false,
    setMailboxLost: isMailboxLost => set({ isMailboxLost }),
}))
