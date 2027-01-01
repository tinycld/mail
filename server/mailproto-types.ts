// Ferrobase gives server code no types of the collections of a Rust peer. This is the part of `mailproto` that the
// server code of this package uses, so that tsc checks its reads. No code imports this file.
import { bool, collection, date, defineSchema, enumOf, text } from '@ferrobase/client/schema'

const mailproto = defineSchema({
    messages: collection({
        fields: {
            mailbox: text({ required: true }),
            // Null only for a draft
            thread: text(),
            from_address: text(),
            from_name: text(),
            subject: text(),
            has_attachments: bool({ required: true, default: false }),
            reasons: text(),
            received_at: date({ required: true }),
            delivered_to: text(),
            direction: enumOf(['in', 'out', 'draft'], { required: true }),
            verdict: text(),
        },
        rules: {},
    }),
    // `owner` is a relation to `users`
    mailboxes: collection({
        fields: {
            kind: enumOf(['personal', 'shared'], { required: true }),
            name: text(),
            owner: text(),
        },
        rules: {},
    }),
    addresses: collection({
        fields: { local_part: text({ required: true }), domain: text({ required: true }) },
        rules: {},
    }),
    domains: collection({ fields: { name: text({ required: true }) }, rules: {} }),
})

declare module 'ferrobase:server' {
    interface Schemas {
        mailproto: typeof mailproto
    }
}
