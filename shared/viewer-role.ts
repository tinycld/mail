export type Role = 'owner' | 'member' | 'reader'

interface MemberRow {
    user?: string | null
    group_id?: string | null
    role: Role
}

const RANK: Record<Role, number> = { reader: 1, member: 2, owner: 3 }

/** A row is of a person directly, or through a group of the person. */
const isOf = (row: MemberRow, userId: string, groupIds: ReadonlySet<string>) =>
    row.user === userId || (row.group_id != null && groupIds.has(row.group_id))

/** The role of a person in a mailbox: a direct row and each row of a group of the person count, as in `mailproto`. */
export function viewerRole(
    rows: readonly MemberRow[],
    userId: string,
    groupIds: ReadonlySet<string>
): Role | null {
    const mine = rows.filter(row => isOf(row, userId, groupIds))
    return mine.toSorted((a, b) => RANK[b.role] - RANK[a.role])[0]?.role ?? null
}

/**
 * The one row that gives a person the role of an owner, or null. The rule of `mailproto` refuses each change of that row
 * by a person who is no manager, also with another owner: the rule does not count the row that changes.
 */
export function onlyOwnerRow<R extends MemberRow>(
    rows: readonly R[],
    userId: string,
    groupIds: ReadonlySet<string>
): R | null {
    const owning = rows.filter(row => row.role === 'owner' && isOf(row, userId, groupIds))
    return owning.length === 1 ? (owning[0] ?? null) : null
}
