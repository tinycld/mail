import { defineManifest } from '@ferrobase/client/manifest'

export default defineManifest({
    name: 'mail',
    version: '1.0.0',
    description: 'Email with shared mailboxes',
    // `mailproto` is a Rust package of the server binary, which the server installs at start as a peer. It is the mail
    // store of this package, and it is inactive until `pkg.mailproto.hostname` and `pkg.mailproto.outbound` have a value.
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2', mailproto: '>=0.0.1 <1' },
    client: {
        nav: { label: 'Mail', icon: 'mail', order: 5 },
        slots: { 'core.packageKey': 'client/package-key' },
        // `account-`: each person who is not a guest opens them. The rules of `mailproto` say what each one can change
        settings: [
            { id: 'account-email', label: 'My email', component: 'settings/email' },
            { id: 'account-mailboxes', label: 'Shared mailboxes', component: 'settings/mailboxes' },
        ],
    },
})
