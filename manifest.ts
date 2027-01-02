import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'mail',
    version: '1.0.0',
    description: 'Email with shared mailboxes',
    // `mailproto` is a Rust package of the server binary, which the server installs at start as a peer. It is the mail
    // store of this package, and it is inactive until `pkg.mailproto.hostname` and `pkg.mailproto.outbound` have a value.
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2', mailproto: '>=0.0.1 <1' },
    // `server/image-proxy.ts` gets the remote images of a mail, from any public host
    capabilities: { fetch: ['*'] },
    config: {
        imageProxyExtraPort: {
            type: 'int',
            default: 0,
            description:
                'Opens one more port than 80 and 443 for the images of any mail, on each host. A `fetch.allowCidr` range is open to these images too. 0 is none. Default: 0',
        },
    },
    client: {
        nav: { label: 'Mail', icon: 'mail', order: 5 },
        slots: {
            'core.packageKey': 'client/package-key',
            'core.notificationTypes': 'client/notification-types',
        },
        // `account-`: each person who is not a guest opens them. The rules of `mailproto` say what each one can change.
        // Each other id is for an admin or owner of the organization
        settings: [
            { id: 'account-email', label: 'My email', component: 'settings/email' },
            { id: 'account-mailboxes', label: 'Shared mailboxes', component: 'settings/mailboxes' },
            {
                id: 'closed-addresses',
                label: 'Closed addresses',
                component: 'settings/closed-addresses',
            },
            {
                id: 'account-notifications',
                label: 'New mail notices',
                component: 'settings/notifications',
            },
        ],
    },
})
