// The people who are members of a mailbox now, direct or through a group. Core leaves out a guest and a disabled person.
import type { ReadDb } from 'ferrobase:server'

const PART = 100

/** Each row of `group_members` of these groups, in parts. */
async function usersOfGroups(db: ReadDb, groups: string[]) {
    const users: string[] = []
    for (let start = 0; start < groups.length; start += PART) {
        const ofGroups = { group_id: { _in: groups.slice(start, start + PART) } }
        for (let after = ''; ; ) {
            const rows = await db.find('group_members', {
                where: { ...ofGroups, id: { _gt: after } },
                orderBy: [{ field: 'id', direction: 'asc' }],
                fields: ['user'],
                limit: PART,
            })
            users.push(...rows.map(row => row.user))
            if (rows.length < PART) break
            after = rows[rows.length - 1].id
        }
    }
    return users
}

export async function membersOf(db: ReadDb, mailbox: string): Promise<string[]> {
    const users: (string | null)[] = []
    const groups: string[] = []
    for (let after = ''; ; ) {
        const rows = await db.find('mailproto/members', {
            where: { mailbox: { _eq: mailbox }, id: { _gt: after } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: ['user', 'group_id'],
            limit: PART,
        })
        users.push(...rows.map(row => row.user ?? null))
        groups.push(...rows.flatMap(row => (row.group_id ? [row.group_id] : [])))
        if (rows.length < PART) break
        after = rows[rows.length - 1].id
    }
    users.push(...(await usersOfGroups(db, [...new Set(groups)])))
    return [...new Set(users.filter(user => user !== null))]
}
