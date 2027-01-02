// The levels `readonly` and `none` of a person in Mail refuse each write of a collection of `mailproto` that a client can
// make. A guard does not run for a write with full authority, so a delivery and the reconciler pass. The reads of
// `mailproto` stay open (G220).
//
// G229: submission and IMAP of `mailproto` will write with full authority, so this guard does not stop them. The level
// of the person must be asked there when they come.
//
// G229 holds for the routes of `mailproto` that delete a message for good too: they run no guard, and a `before` hook of
// `mailproto/messages` gets no user for them. So the server does not refuse these levels there, and only the screens do.
// `server/delete-forever.test.ts` turns red when the routes refuse them.
import { hooks, reject } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'

// Each collection of `mailproto` whose rules take a write of a client. `threads`, `messages`, `thread_states` and
// `deliveries` have no write rule, so only the server writes them
guardPackageWrites({ hooks, reject }, 'mail', [], {
    ofPeers: [
        'mailproto/domains',
        'mailproto/domain_groups',
        'mailproto/mailboxes',
        'mailproto/members',
        'mailproto/addresses',
        'mailproto/profiles',
        'mailproto/identities',
        'mailproto/folders',
        'mailproto/states',
    ],
})
