const manifest = {
    name: 'Mail',
    slug: 'mail',
    version: '0.12.2',
    description: 'Gmail-style email for your server',
    routes: { directory: 'screens' },
    nav: { label: 'Mail', icon: 'mail', order: 5, shortcut: 'm' },
    sidebar: { component: 'sidebar' },
    slots: ['sidebar.after-labels', 'setup-domain-options'],
    // GroupRemovalNotice sits inside core's confirm to remove a person from a
    // group, or to delete a group, and names the addresses the person or the
    // members lose. MemberEmailPanel and GroupEmailPanel add an Email section
    // to core's member and group drawers.
    sidebarContributions: [
        { target: 'core', slot: 'group-member-removal', component: 'settings/GroupRemovalNotice' },
        {
            target: 'core',
            slot: 'member-drawer',
            component: 'settings/MemberEmailPanel',
            label: 'Email',
        },
        {
            target: 'core',
            slot: 'group-drawer',
            component: 'settings/GroupEmailPanel',
            label: 'Email',
        },
    ],
    setupSteps: [
        {
            id: 'email-domain',
            label: 'Domain',
            module: 'setup/EmailDomainStep',
            order: 'a2V',
        },
        { id: 'address', label: 'Address', module: 'setup/AddressStep', order: 'a2k' },
    ],
    settings: [
        // 'Domains' — matches the screen's own heading, and keeps this
        // distinct from the systemSettings 'Provider' panel below, which is
        // where the provider itself is chosen.
        { slug: 'provider', label: 'Domains', component: 'settings/provider' },
        { slug: 'mailboxes', label: 'Shared inboxes', component: 'settings/mailboxes' },
        {
            slug: 'classification',
            label: 'AI classification',
            component: 'settings/ClassificationOrg',
        },
    ],
    accountSettings: [
        { slug: 'email', label: 'Email', component: 'settings/AccountEmail' },
        { slug: 'mail-apps', label: 'Mail apps', component: 'settings/MailAppSetup' },
        {
            slug: 'classification',
            label: 'AI classification',
            component: 'settings/Classification',
        },
    ],
    // keyPrefix: these are deployment-wide credentials. Where a service provider
    // owns them, this panel is hidden — it could not save there, because the
    // values live in the provider's memory and never reach this deployment's
    // database. The org-scoped 'provider' panel above (Domains) is unaffected
    // and stays editable everywhere.
    systemSettings: [
        {
            slug: 'provider',
            label: 'Provider',
            component: 'system-settings/provider',
            keyPrefix: 'mail.',
        },
    ],
    migrations: { directory: 'pb-migrations' },
    collections: { register: 'collections', types: 'types' },
    help: { directory: 'help' },
    notifications: { events: 'notify-events' },
    // The server notifications this package sends (the Type each notify call
    // in server/ passes). Settings → Notifications shows a switch for each, and
    // the server skips a type the user turned off.
    notificationTypes: [
        // settings: the batching choice, shown under the switch while it is on.
        {
            type: 'mail_new_message',
            label: 'New messages',
            settings: 'settings/NotificationBatching',
        },
        // Sent to owners and admins only. Core's notificationTypes has no role
        // field, so every user sees the switch; the label says who gets it.
        {
            type: 'mail.sender_contained',
            label: 'An account suspended after delivery failures (administrators)',
        },
    ],
    seed: { script: 'seed' },
    // Mail is searchable through core's federated /api/search, which reads the
    // Go source registered in server/. The in-app advanced search keeps its own
    // /api/mail/search route — that is a different feature, with structured
    // filters the palette does not offer.
    search: { adapter: 'search-adapter' },
    automation: { definitions: 'automation' },
    // An address row holds only its local part and a domain id, so without
    // this the rule builder's "Received at address" picker lists record ids.
    recordLabels: {
        mail_addresses: {
            format: '{local_part}@{domain.domain}',
            relations: { domain: 'mail_domains' },
        },
    },
    server: { package: 'server', module: 'tinycld.org/packages/mail' },
    // The supervisor that holds the public ports binds these once and hands
    // each one to whichever server child is current, by name; mail's own-ports path
    // (registerMailListeners) asks for them by the same names before it
    // binds anything itself. addrEnv/enabled mirror the env vars
    // server/imap_server.go, server/smtp_server.go and
    // server/smtp_inbound_server.go already read.
    ports: [
        {
            name: 'imaps',
            port: 993,
            addrEnv: 'IMAPS_ADDR',
            enabled: { env: 'IMAP_ENABLED', default: true },
        },
        {
            name: 'submissions',
            port: 465,
            addrEnv: 'SMTPS_ADDR',
            enabled: { env: 'SMTP_ENABLED', default: true },
        },
        {
            name: 'smtp',
            port: 25,
            addrEnv: 'SMTP_INBOUND_ADDR',
            enabled: { env: 'MAIL_INBOUND_SMTP_ENABLED', default: false },
        },
    ],
    // The API payload contract (server/api) generated into
    // @tinycld/app-generated/mail-api — hooks import those types, so the
    // peerVersions floor below must stay >= the core that ships the emitter.
    payloads: { package: 'server/api' },
    // `tinycld mail ...` commands, compiled into the per-org CLI binary by
    // gen-cli.ts. The OAuth scopes the commands need are registered by
    // server/oauth_scopes.go, never declared here.
    // Cobra is the source of truth for the command list and --help.
    cli: {
        package: 'cli',
        module: 'tinycld.org/packages/mail/cli',
    },
    repository: { url: 'https://github.com/tinycld/mail' },
    // Pinned to the 0.13 core line. The oldest core features this version
    // uses (the group-member-removal slot, MultiSelectInput, useMyLiveQuery's
    // queryKey, the app on group membership events, `mailhost` and
    // `useMailHost`) arrived in 0.8.0, so the floor covers them.
    peerVersions: { '@tinycld/core': '>=0.13.0 <0.14.0' },
}

export default manifest
