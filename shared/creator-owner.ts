// G209: a manager who is not a member of a mailbox reads nothing of it, so a manager who makes one would not see it after
// the save. Until G209 is done, the create puts that manager in as an owner. This file is all of the interim.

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
