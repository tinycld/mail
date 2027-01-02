/**
 * The most state rows, one for each message, that one write of an action changes. An action of more rows runs in parts of
 * at most this many, and a conversation is whole in one part, so a conversation of more rows is refused.
 *
 * The guards of the access level run for each row, and a batch has 5 s for its guards. Measured with each hook limit at a
 * quarter, as a person with a row of the level `full` and with no row, for a move, a mark and a star, in one mailbox and in
 * five, on an M4 Pro with other work (load 10 to 100):
 * - CPU at a quarter (1250 ms), wall backstop as it is: each case passed at 1900 rows or more. A star of a person with the
 *   row passed at 4200 and failed at 4300 (one mailbox), and passed at 4300 and failed at 4400 (five).
 * - CPU and wall both at a quarter: the smallest case passed at 900 rows, and the sizes went up and down with the load.
 * This number is the lower of the two results.
 */
export const MOST_STATES_IN_A_WRITE = 900

/**
 * The most state rows in one write of the marks as read of open messages. One write can have as many marks as the
 * thread has open cards, which has no bound, and `MOST_STATES_IN_A_WRITE` does not prove 950.
 */
export const MOST_MARKS_IN_A_WRITE = 100

/**
 * The most member rows of a new shared mailbox, the row of its maker included. The create is one write, and the audit
 * hook of its member rows has 100 ms of CPU. Measured on an M4 Pro with other work (load 160 to 190), with that limit at
 * a quarter: 100 rows passed 20 of 20 writes, 150 rows 19 of 20. The hook takes some 11 ms of CPU for 100 rows there
 * (load 140), so a machine that is 4 times slower stays below half of the limit.
 */
export const MOST_MEMBERS_IN_A_CREATE = 100
