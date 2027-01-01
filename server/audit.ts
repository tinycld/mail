// The audit log of what a person changes in the setup of mail: `mailproto` has its own log of the state of a message
// only. A write of the server, as a delivery, has no user and gives no entry.
import { hooks } from 'ferrobase:server'
import { auditCollection, findNamed } from '@tinycld/core/server/audit'

auditCollection({ hooks }, 'mailproto/domains', { label: 'name', typeName: 'Mail domain' })
auditCollection({ hooks }, 'mailproto/mailboxes', { label: 'name', typeName: 'Mailbox' })

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

// A row of two ids says nothing to a person
auditCollection({ hooks }, 'mailproto/members', {
    typeName: 'Member of a mailbox',
    async labelRecords(records, db) {
        const ids = (field: string) =>
            records.map(record => textOf(record[field])).filter(id => id !== '')
        const people = await findNamed(db, 'users', ids('user'))
        const groups = await findNamed(db, 'user_groups', ids('group_id'))
        return records.map(
            ({ user, group_id }) => people.get(textOf(user)) ?? groups.get(textOf(group_id)) ?? null
        )
    },
})

auditCollection({ hooks }, 'mailproto/addresses', {
    label: 'local_part',
    typeName: 'Mail address',
})
