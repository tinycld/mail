// Ferrobase gives server code no types of the collections of a Rust peer. `shared/mailproto.ts` has the part that this
// package uses, so that tsc checks the reads of the server code. No code imports this file.
import type mailproto from '@tinycld/mail/shared/mailproto'

declare module 'ferrobase:server' {
    interface Schemas {
        mailproto: typeof mailproto
    }
}
