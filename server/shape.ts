import type { FieldShape, SchemaShape } from '@tinycld/core/server/automation/registry'

const text: FieldShape = { type: 'text' }
const flag: FieldShape = { type: 'boolean' }

/**
 * The fields that the rules and their checks use. Server code cannot import the value of `schema.ts`, so a test compares
 * the two. Core gives `accepts` and the send guard only these when a record is too large to read.
 */
export const shape: SchemaShape = {
    'mail/arrivals': {
        fields: {
            mailbox: text,
            subject: text,
            from_address: text,
            from_name: text,
            has_attachments: flag,
            delivered_address: text,
            is_automatic: flag,
            verdict: text,
        },
    },
}
