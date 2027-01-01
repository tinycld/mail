// The delete of a mailbox takes its member rows in one transaction, which the screen and the server refuse above this
// number. The messages have no such bound: a job deletes them in parts.

/** G217: the audit hook of each member row shares 100 ms in the delete, which passes no more at about 800 rows. */
export const MOST_MEMBER_ROWS = 500

/** The text for the user, or null when the delete can go on. */
export function deleteRefusal({ memberRows }: { memberRows: number }) {
    if (memberRows <= MOST_MEMBER_ROWS) return null
    return `This mailbox has more than ${MOST_MEMBER_ROWS} members. Remove members first, then delete it.`
}
