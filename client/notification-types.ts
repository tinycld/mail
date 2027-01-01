import type { NotificationTypes } from '@tinycld/core/client/lib/notify/notification-types'

export default {
    label: 'Mail',
    types: [
        {
            type: 'mail_new_message',
            label: 'New mail',
            description: 'One notification for the new mail of a mailbox, each 2 minutes at most',
        },
    ],
} satisfies NotificationTypes
