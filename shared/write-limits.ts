/**
 * The most state rows, one for each message, that one action changes in its one write. A larger action is refused before
 * it writes, so it is never half done. An undo writes the same rows, so the bound holds for it too.
 *
 * The guards of the access level run for each row, and a batch has 5 s for its guards. Measured with each hook limit at a
 * quarter, as a person with a row of the level `full` and with no row, for a move, a mark and a star, in one mailbox and in
 * five, on an M4 Pro with other work (load 10 to 100):
 * - CPU at a quarter (1250 ms), wall backstop as it is: each case passed at 1900 rows or more.
 * - CPU and wall both at a quarter: the smallest case passed at 900 rows, and the sizes went up and down with the load.
 * This number is between the two. Measure it again on a quiet machine before you make it larger.
 */
export const MOST_STATES_IN_A_WRITE = 1000
