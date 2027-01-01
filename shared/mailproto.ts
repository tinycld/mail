// The collections and fields of the Rust package `mailproto` that this package uses. Ferrobase gives no typed handle of
// them, so this is the only copy: the screens and the server code take their types and handles from here.
// `mailproto.test.ts` compares it with the schema that the binary of the pin gives. The rules are those of `mailproto`,
// so this module has none.
import {
    bool,
    collection,
    date,
    defineSchema,
    enumOf,
    int,
    json,
    relation,
    text,
} from '@ferrobase/client/schema'

const domains = collection({
    fields: {
        name: text({ required: true, unique: true }),
        status: enumOf(['pending', 'active', 'failing'], { required: true, default: 'pending' }),
        checks: json(),
        checked_at: date(),
        coverage: enumOf(['everyone', 'groups', 'manual'], {
            required: true,
            default: 'everyone',
        }),
        inbound: bool({ required: true, default: true }),
        outbound: bool({ required: true, default: true }),
    },
    rules: {},
})

const mailboxes = collection({
    fields: {
        kind: enumOf(['personal', 'shared'], { required: true, default: 'shared' }),
        name: text(),
        display_name: text(),
        owner: relation('users', { onDelete: 'cascade' }),
        quota_bytes: int(),
        used_bytes: int({ required: true, default: 0 }),
        message_count: int({ required: true, default: 0 }),
    },
    rules: {},
})

const members = collection({
    fields: {
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        user: relation('users', { onDelete: 'cascade' }),
        group_id: relation('user_groups', { onDelete: 'cascade' }),
        role: enumOf(['owner', 'member', 'reader'], { required: true }),
    },
    rules: {},
})

const addresses = collection({
    fields: {
        local_part: text({ required: true }),
        domain: relation('domains', { required: true, onDelete: 'cascade' }),
        mailbox: relation('mailboxes', { onDelete: 'cascade' }),
        group_id: relation('user_groups', { onDelete: 'cascade' }),
        source: enumOf(['manual', 'rule'], { required: true, default: 'manual' }),
    },
    rules: {},
})

const profiles = collection({
    fields: {
        user: relation('users', { required: true, unique: true, onDelete: 'cascade' }),
        email_name: text({ unique: true }),
        inbox: relation('mailboxes', { onDelete: 'setNull' }),
        default_identity: relation('identities', { onDelete: 'setNull' }),
        notify: enumOf(['all', 'off'], { required: true, default: 'all' }),
    },
    rules: {},
})

const identities = collection({
    fields: {
        user: relation('users', { required: true, onDelete: 'cascade' }),
        address: relation('addresses', { required: true, onDelete: 'cascade' }),
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        display_name: text(),
    },
    rules: {},
})

// Only the server code reads these two, and only these fields
const threads = collection({
    fields: { mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }) },
    rules: {},
})

const messages = collection({
    fields: {
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        // Null only for a draft
        thread: relation('threads', { onDelete: 'cascade' }),
        size: int({ required: true }),
        from_address: text(),
        from_name: text(),
        subject: text(),
        has_attachments: bool({ required: true, default: false }),
        reasons: text(),
        received_at: date({ required: true }),
        delivered_to: relation('addresses', { onDelete: 'setNull' }),
        direction: enumOf(['in', 'out', 'draft'], { required: true }),
        verdict: text(),
    },
    rules: {},
})

const mailproto = defineSchema({
    domains,
    mailboxes,
    members,
    addresses,
    profiles,
    identities,
    threads,
    messages,
})

export default mailproto
