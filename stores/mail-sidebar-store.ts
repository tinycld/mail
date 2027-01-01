import { asyncStorage, create, persist } from '@tinycld/core/client/lib/store'

interface MailSidebarState {
    /** The mailboxes that the person opened or closed. Another one has the default of its place. */
    open: Record<string, boolean>
    setOpen: (mailbox: string, isOpen: boolean) => void
}

export const useMailSidebarStore = create<MailSidebarState>()(
    persist(
        set => ({
            open: {},
            setOpen: (mailbox, isOpen) =>
                set(state => ({ open: { ...state.open, [mailbox]: isOpen } })),
        }),
        { name: 'tinycld_mail_sidebar', storage: asyncStorage }
    )
)
