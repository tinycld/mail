/**
 * The name that the screens show for a mailbox, which is also the text that a person types to delete it. The server
 * checks the same text.
 */
export const shownMailboxName = (name: string | null | undefined) =>
    name || 'Mailbox without a name'
