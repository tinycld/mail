import {
    and,
    bool,
    collection,
    date,
    defineSchema,
    eq,
    exists,
    inList,
    json,
    or,
    peerCollection,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'
import { mayReadPackage } from './schema/package-level'
import { throughGroup } from './schema/through-group'

// G212: the ids of `mailproto` are texts, and no relations. With a relation, the seed of the Rust package `mailproto`
// cannot write its own rows (`package_scope`), so no server with a seed starts. When G212 is done, they are relations
// that delete the row with its message, mailbox and thread, and the jobs of `server/arrivals.ts` for left-over rows go.
const members = peerCollection('mailproto/members', ['mailbox', 'user', 'group_id'])
const messages = peerCollection('mailproto/messages', ['mailbox'])

// The same people as the read rules of `mailproto`: a member of the mailbox, direct or through a group. A guest and a
// deleted user (with an empty role) are none, also with a row.
const isMember = (mailbox: Parameters<typeof eq>[1]) =>
    or(
        and(
            inList(user.role, ['owner', 'admin', 'member']),
            exists(members, row => and(eq(row.mailbox, mailbox), eq(row.user, user.id)))
        ),
        throughGroup(members, row => eq(row.mailbox, mailbox))
    )

/** One row for each delivered copy of a mail: what a list of news needs, and no text of the message. A job writes it. */
const arrivals = collection({
    fields: {
        message: text({ required: true }),
        mailbox: text({ required: true }),
        thread: text({ required: true }),
        from_address: text(),
        from_name: text(),
        subject: text(),
        has_attachments: bool({ required: true, default: false }),
        // No rule sends a mail because of such a mail
        is_automatic: bool({ required: true, default: false }),
        received_at: date({ required: true }),
        delivered_to: text(),
        delivered_address: text(),
        // Of the spam check: a later rule or notification must skip junk
        verdict: text(),
    },
    indexes: [
        { fields: ['message'], unique: true },
        { fields: ['mailbox', 'received_at'] },
        { fields: ['thread'] },
        { fields: ['delivered_to'] },
        // The delete of old rows
        { fields: ['received_at'] },
    ],
    rules: {
        // The message must be there, in the mailbox of the row: a row that a delete left behind is for no person, also not
        // in a new mailbox that got the same id
        // 5 of the 8 `exists` of a rule: 3 of a member, 1 of the message and 1 of the level
        read: row =>
            and(
                isMember(row.mailbox),
                exists(messages, message =>
                    and(eq(message.id, row.message), eq(message.mailbox, row.mailbox))
                ),
                mayReadPackage('mail')
            ),
    },
})

/**
 * The person whom a removal named as the new owner of a personal mailbox, for the storage limit (`server/storage.ts`):
 * the member rows of `mailproto` do not say which `owner` row a removal made. Only the offboard writes it. With no rule,
 * no user reads or writes a row.
 */
const heirs = collection({
    fields: {
        // A text for the reason above (G212)
        mailbox: text({ required: true }),
        // The delete of a user keeps the row: the read asks if the user can still be the heir
        user: relation('users', { required: true, onDelete: 'cascade' }),
    },
    indexes: [{ fields: ['mailbox'], unique: true }],
    rules: {},
})

/**
 * One row for each message that a notification is still about, or will be (`server/notify.ts`), with the id of the
 * message. It has no rule, so only server code reads and writes it.
 */
const notices = collection({
    fields: {
        mailbox: text({ required: true }),
        sent: bool({ required: true, default: false }),
        /** The ids of the people who got the notification. */
        users: json(),
    },
    indexes: [{ fields: ['mailbox', 'sent'] }],
    rules: {},
})

/** The choices of one person, with the id of that person. With no row: a notification of every sender. */
const settings = collection({
    fields: {
        user: relation('users', { required: true, unique: true, onDelete: 'cascade' }),
        important_only: bool({ required: true, default: false }),
    },
    rules: {
        read: row => eq(row.user, user.id),
        create: row => and(eq(row.user, user.id), eq(row.id, user.id)),
        update: row => eq(row.user, user.id),
    },
})

export default defineSchema({ arrivals, heirs, notices, settings })
