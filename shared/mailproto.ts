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
    file,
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
        // A removed address stays as a closed row: no mail comes to it, and its messages keep their link
        closed: bool({ required: true, default: false }),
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

const folders = collection({
    fields: {
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        name: text({ required: true }),
        special: enumOf(['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash']),
    },
    rules: {},
})

const threads = collection({
    fields: {
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        subject: text(),
        snippet: text(),
        latest_at: date(),
        message_count: int({ required: true, default: 0 }),
        has_attachments: bool({ required: true, default: false }),
        participants: text(),
        // Of the newest message, as it came
        latest_subject: text(),
        // At most 10, each with `address` and `name`
        senders: json(),
    },
    rules: {},
})

const thread_states = collection({
    fields: {
        thread: relation('threads', { required: true, onDelete: 'cascade' }),
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        latest_at: date(),
        unread: int({ required: true, default: 0 }),
        total: int({ required: true, default: 0 }),
        flagged: int({ required: true, default: 0 }),
        folders: text({ required: true, default: '' }),
    },
    rules: {},
    // With this index, a join on `thread` is a key load, which takes any number of values. Else it is a filter of at most
    // 100 values, and one read of a list can give more: it gets all rows of one time
    indexes: [{ fields: ['thread'], unique: true }, { fields: ['mailbox', 'latest_at'] }],
})

const states = collection({
    fields: {
        message: relation('messages', { required: true, onDelete: 'cascade' }),
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        // Null exactly for a draft
        thread: relation('threads', { onDelete: 'cascade' }),
        folder: relation('folders', { required: true, onDelete: 'cascade' }),
        seen: bool({ required: true, default: false }),
        flagged: bool({ required: true, default: false }),
        answered: bool({ required: true, default: false }),
        draft: bool({ required: true, default: false }),
        deleted: bool({ required: true, default: false }),
        keywords: text({ required: true, default: '' }),
        received_at: date({ required: true }),
    },
    rules: {},
})

// A part of the fields. A live query still gets each field of a row (G156)
const messages = collection({
    fields: {
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        // Null only for a draft
        thread: relation('threads', { onDelete: 'cascade' }),
        size: int({ required: true }),
        // The message as it came. Only the seed writes it here
        raw: file({ required: true }),
        // Who wrote a message of the app, such as a draft
        sent_by: relation('users', { onDelete: 'setNull' }),
        from_address: text(),
        from_name: text(),
        to_text: text(),
        snippet: text(),
        subject: text(),
        has_attachments: bool({ required: true, default: false }),
        reasons: text(),
        received_at: date({ required: true }),
        delivered_to: relation('addresses', { onDelete: 'setNull' }),
        direction: enumOf(['in', 'out', 'draft'], { required: true }),
        verdict: text(),
        cc_text: text(),
        // The part list: `shared/attachments.ts` has the shape
        parts: json(),
        // The cache of the sanitized HTML. The first read of `GET …/html` makes it
        html: file(),
        // The text of the body, for a message with no HTML and for a draft
        body_text: text(),
        // The text of the files of the message, which a job makes after the delivery. The screens read only its snippet
        attachment_text: text(),
    },
    // The handle of a search needs the index of the collection
    search: {
        fields: ['subject', 'from_address', 'from_name', 'to_text', 'body_text', 'attachment_text'],
        analyzer: 'words',
    },
    rules: {},
})

const deliveries = collection({
    fields: {
        message: relation('messages', { required: true, onDelete: 'cascade' }),
        mailbox: relation('mailboxes', { required: true, onDelete: 'cascade' }),
        recipient: text({ required: true }),
        status: enumOf(
            ['queued', 'sent', 'delivered', 'deferred', 'bounced', 'complaint', 'refused'],
            { required: true }
        ),
        code: text(),
        detail: text(),
        attempts: int({ required: true, default: 0 }),
        next_at: date(),
        updated_at: date(),
    },
    rules: {},
})

const mailproto = defineSchema({
    deliveries,
    domains,
    mailboxes,
    members,
    addresses,
    profiles,
    identities,
    folders,
    threads,
    thread_states,
    states,
    messages,
})

export default mailproto
