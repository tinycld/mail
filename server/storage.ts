// The bytes of the mail count for the storage limit of core. `mailproto` holds them: `used_bytes` of a mailbox is the sum
// of the sizes of its raw messages, drafts and sent mail too. A shared mailbox has no owner, so only the total counts it.
// A collection of a peer gets no hook: no delivery is refused, and only the hourly recount counts it ("Storage limit" in
// `CONVERSION.md` of the app).
import { cron, hooks, jobs, log, reject } from 'ferrobase:server'
import { registerStorageSources } from '@tinycld/core/server/quota/storage-source'

registerStorageSources({ cron, hooks, jobs, log, reject }, [
    {
        package: 'mail',
        collection: 'mailproto/mailboxes',
        sizeField: 'used_bytes',
        ownerField: 'owner',
    },
])
