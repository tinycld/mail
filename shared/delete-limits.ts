// The size of a mailbox that one delete can remove. Above it the screen refuses the delete with a clear text. The database
// does not have these limits: above its own ones it refuses the delete and keeps the mailbox.

/**
 * Measured: a delete of 1,000 messages takes about 0.4 s, and each other write waits that long. 5,000 take 1.4 s. The
 * final measure P9 can still change the number. A delete also counts the bytes of its rows to a limit of 256 MiB, and one
 * message row can have 2 MiB of text: such a mailbox is refused by the database below this number.
 */
export const MOST_MESSAGES = 1000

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
