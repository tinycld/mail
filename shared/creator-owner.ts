// A manager who makes a mailbox and is not in the list of its members gets in as an owner. A manager who is no member
// sees the mailbox in the settings and reads no mail of it. G209 is open: the choice to keep this default stands.

interface MemberEntry {
    /** `user:<id>` or `group:<id>`. */
    principal: string
    role: 'owner' | 'member' | 'reader'
}

export const needsCreatorRow = (members: readonly MemberEntry[], userId: string) =>
    !members.some(member => member.principal === `user:${userId}`)

export function withCreatorAsOwner(members: readonly MemberEntry[], userId: string): MemberEntry[] {
    if (!needsCreatorRow(members, userId)) return [...members]
    return [{ principal: `user:${userId}`, role: 'owner' }, ...members]
}
