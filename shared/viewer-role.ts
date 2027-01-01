export type Role = 'owner' | 'member' | 'reader'

interface MemberRow {
    user?: string | null
    group_id?: string | null
    role: Role
}

const RANK: Record<Role, number> = { reader: 1, member: 2, owner: 3 }

/** The role of a person in a mailbox: a direct row and each row of a group of the person count, as in `mailproto`. */
export function viewerRole(
    rows: readonly MemberRow[],
    userId: string,
    groupIds: ReadonlySet<string>
): Role | null {
    const mine = rows.filter(
        row => row.user === userId || (row.group_id != null && groupIds.has(row.group_id))
    )
    return mine.toSorted((a, b) => RANK[b.role] - RANK[a.role])[0]?.role ?? null
}
