// The size of a mailbox that one delete can remove. Above it the screen refuses the delete with a clear text. The database
// does not have these limits: above its own ones it refuses the delete and keeps the mailbox.

/**
 * A value with care until measure P9 gives the number. A delete counts the bytes of each row of the mailbox to a limit of
 * 256 MiB, and one message row can have 2 MiB of text.
 */
export const MOST_MESSAGES = 100

/** G217: the audit hook of each member row shares 100 ms in the delete, which passes no more at about 800 rows. */
export const MOST_MEMBER_ROWS = 500

/** The text for the user, or null when the delete can go on. */
export function deleteRefusal({ messages, memberRows }: { messages: number; memberRows: number }) {
    if (messages > MOST_MESSAGES) {
        return `This mailbox has more than ${MOST_MESSAGES} messages. A mailbox of that size cannot be deleted here.`
    }
    if (memberRows > MOST_MEMBER_ROWS) {
        return `This mailbox has more than ${MOST_MEMBER_ROWS} members. Remove members first, then delete it.`
    }
    return null
}
