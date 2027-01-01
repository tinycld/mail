import { useWritableMailboxes } from './use-writable-mailboxes'

/** False for a reader of the mailbox, for a person who only reads mail, and while the role is not known. */
export function useCanMarkRead(mailboxId: string | undefined) {
    const writable = useWritableMailboxes(mailboxId ? [mailboxId] : [])
    return writable.has(mailboxId ?? '')
}
