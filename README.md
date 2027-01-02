# mail

Gmail-style email for your server — threaded conversations, rich-text composer, attachments, delivery tracking, a privacy-preserving image proxy, custom domains, and native IMAP + SMTP servers so any desktop or mobile mail client just works.

A feature package for the [tinycld](https://tinycld.org/) ecosystem. Lives as a standalone git repo alongside the [`tinycld`](https://tinycld.org/) app shell and other sibling feature packages (`drive`, `contacts`, `calendar`, `calc`, `text`, `boards`, `books`, `google-takeout-import`). `@tinycld/core` is the shared runtime/UI library, nested inside the `tinycld` shell repo at `tinycld/core/` and imported as `@tinycld/core`.

## Rule of the server code

**No hook of this package runs in the transaction of a delivery.** A hook there that fails makes the server refuse the mail with `451`. That transaction writes these collections of `mailproto`: `mailboxes`, `folders`, `threads`, `messages`, `states` and `thread_states`. It also writes rows of `files` of core. Add no `beforeCommit` hook on one of them, and thus no `auditCollection`, and no `before` hook of a create or an update. A `before` hook of a delete is permitted, because a delivery deletes no row: `mailproto/messages` has two. Work after a delivery starts from `mailproto.delivered`, and runs in a job. `server/delivery-hooks.test.ts` proves the rule.

So the audit log has no entry for the create or rename of a mailbox (G217). Ferrobase has a native audit of domains, mailboxes, members and addresses, but the screen "Audit log" of core reads only `core/audit_logs`, so an admin does not see those rows. This package makes the entries for all but mailboxes, and one entry for the delete of a mailbox (`server/audit.ts`). They stay until a screen shows the native rows. A remove of an address has the verb `removed`; a reopen or a give to another mailbox has `reopened`. Both have the names of the mailboxes, and no "updated" entry. At a removal with no new owner `server/offboard.ts` writes the `removed` entries. The screen **Closed addresses** (`settings/closed-addresses.tsx`) is for an admin or owner, and the rules of `mailproto` decide each write (`server/closed-addresses.test.ts`).

The delete of a mailbox takes no more than 500 member rows, because the hooks of one commit share 100 ms (measured: 500 rows pass with 136 ms clock and 63 ms CPU; 1,000 fail). This limit goes with the hook.

## Access level of a person

An owner or an admin sets the level of a person in Mail ("Package access" in `CONVERSION.md` of the app).

- The read rule of `mail/arrivals` refuses the level `none` (`mayReadPackage`).
- `server/guards.ts` refuses each write of a client in `mailproto` for the levels `readonly` and `none`. A function that writes with full authority for a person, such as `mail.deleteMailbox`, calls `requirePackageWrite` first. A delivery, the reconciler, the hand-over at the removal of a person and the delete job write with full authority, and no guard runs (`server/delivery-hooks.test.ts`).
- G220: the read rules of `mailproto` are its own. A person with the level `none` still reads the mail of their mailboxes by sync, by HTTP and later by IMAP. To take it away, remove the person from the mailbox.
- Cost of the guard on a busy development machine, median of 7 client writes, with and without it: 200 messages marked as read 114 and 31 ms, 1,000 marked as read 650 and 160 ms, 200 member rows deleted 200 and 66 ms.
- One write of a person with more than about 4,000 records fails with the guard (`hook_timeout` at 8,000). No screen sends so many.
- G229: submission and IMAP of `mailproto` will write with full authority, so `server/guards.ts` does not stop them. The level must be asked there when they come.

| Gap | What is missing | What this package does until then |
|---|---|---|
| G208, G229 | No setting stops the built-in push of new mail of `mailproto`, and the push does not ask the level of a person in Mail | `server/push-off.ts` keeps `profiles.notify` at `off`, and the notification of new mail of this package is the only one (`server/notify.ts`). A seeded profile has `all` until its next write (the seed runs no hook) |
| G200 | A search reads a last term of one letter as a whole word | `cutLastLetter` of `shared/search-form.ts` does not send it, and `hasWordStarting` reads it over the hits. Both go, with `letter` of a part, at a pin that has the fix |
| G243 | `DELETE /api/mailproto/messages/{id}` deletes a message in any folder | `deleteMessages` of `lib/delete-forever.ts` reads the folder of each message from the server again, directly before the deletes of each part of 20, and skips one that moved. A move between that read and the delete still loses the message |
| G233 | A live list above 10,000 rows cannot recover by itself: a change of view can read the whole view, which the server refuses (`too_many_rows`) | Nothing. The screen shows "Your mail did not load", and **Try again** or a reload of the page gets the list |
| G241 | The native audit row of a change of a rule cannot name the person or the rule | `server/automation-audit.ts` writes an entry in the log of core for each change of a rule, but not in the own mailbox of its author: one more write for each changed message. It goes with G241 |
| G237 | `mailproto` can lose the store of the sanitized HTML of a message that changes at the time of its first read | `lib/load-body.ts` reads the HTML one more time when `mail.imageToken` says `body_not_ready`; if the second call says it too, the screen shows no remote picture. At a pin that has the fix, the second read and `body_not_ready` of `lib/load-body.ts` and `tests/image-token.ts` go |

## Storage

The mail counts for the storage limit of core (`server/storage.ts`, `server/storage.test.ts`). The one source is `used_bytes` of `mailproto/mailboxes`: the sum of the sizes of the raw messages, drafts and sent mail too. Only the hourly recount counts it, and no delivery is refused. Nothing else counts the same bytes.

- A personal mailbox counts for its person, also a disabled one and one who became a guest. A shared mailbox counts only for the organization.
- The mailbox of a removed person keeps that person as its owner, so the owner field does not say whose the bytes are. The source has the function `bytesByUser`: the mailbox counts one time, for the new owner whom the removal named. The offboard writes that person to `mail/heirs`, which only the server reads and writes. The named person counts while that person is not deleted, not a guest (a guest reads no mailbox) and has a direct `owner` row of the mailbox. A later removal of another owner, such as an admin who took access, does not change the name. A removal of the named person, or a removal when the named person can no longer count, names its new owner. With no named person who counts, the user of the first direct `owner` row, by id, who is not deleted and not a guest counts. With no owner who is still here it counts only for the organization. A `member` row, a `reader` row and a row of a group count for nobody, and so does each row in the mailbox of another person who is not deleted.
- The total of the organization does not depend on this, so a hand-over does not change it.
- An inherited mailbox stays with the person named first, while that person can use it.
- The function reads in pages. One recount part for 99 people who have 20 inherited mailboxes each, all with a named owner, took 92 ms on a development machine with a load average of 25 to 30. A part has 1 s of CPU time.
- The offboard step of Mail for a leaver with inherited mailboxes, on the same machine and load: 13 ms of CPU time with 20, and 49 to 62 ms with 100 (dry run and removal). The removal request took 18 and 57 to 75 ms. All offboard hooks of one removal have 5 s together. More than 100 mailboxes were not measured.
- A mailbox in delete keeps its bytes until its row goes, at the end of the delete: a delete of a message row does not change `used_bytes`. A reconcile in the meantime computes it again.
- One mail to N mailboxes is stored one time but counts N times in the total of the organization.
- The HTML file that `mailproto` makes from a message is not counted.
- A change of the owners shows at the next recount. The recount counts the users in parts, so a hand-over between two parts of one run can count a mailbox two times or not at all, until the run after it. In that hour, a counter that is too high can also refuse an upload of that person.

## Delete of a mailbox

One delete of the mailbox row takes all its mail in one transaction, which holds each other write for its whole time. So `mail.deleteMailbox` (`server/delete-mailbox.ts`) hides the mailbox in one short transaction: it removes the member and identity rows, renames each address to `DELETED-<id>-<new id>` and puts a mark in `kv`. A job then deletes the arrivals, the messages and the threads in parts, and the mailbox row last. Only the mark lets the job delete. A daily job puts each delete with a mark in the queue again. The audit log gets one entry, "deleted" with the name.

No mail reaches a mailbox in delete: a recipient is made lower case before it is compared, and the renamed address has capital letters. While the mark is there, no member row and no address can be made for the mailbox, changed, or moved to or from it, and no person can delete one of its addresses ("This mailbox is being deleted."). A delete of the whole domain still takes them.

- The address rows stay to the end: the delete of an address clears `delivered_to` of each message that it took (0.7 s for 5,000 messages; for 49,000 the database refuses the write with `write_too_large`).
- Until the job ends, a user of mail can read the renamed address rows.
- The files of the deleted messages stay on disk until the hourly sweep of the server.
- The native audit of `mailproto` adds one row for each message state that the job deletes. The server keeps them for `audit.keepDays`, and only a superuser reads them.

## What it does

Sits on top of a pluggable mail provider (`server/provider.go`). Two implementations ship: **Postmark** (outbound via its REST API, inbound via a webhook after DNS routing) and **self-hosted SMTP** (`server/smtp_provider.go` — outbound straight to the recipient's MX, inbound via the built-in port-25 listener in `server/smtp_inbound_server.go` or by polling an existing IMAP account in `server/imap_fetcher.go`). In between, Mail holds the canonical record of every message in PocketBase with proper threading, per-user state, and an SQLite FTS5 search index.

User-facing features:

- **Personal and shared mailboxes** — every non-guest user gets a personal mailbox and a `mail_identities` row (their email name) when their `users` record is created or a guest is promoted (`registerIdentityHooks` in `server/identities.go`). If no domain is verified yet, this happens when a domain is verified. Shared mailboxes can have additional members with `owner` or `member` roles; a group can also be a member (role `member` only). Personal mailboxes are cleaned up when the `users` record is deleted.
- **Addresses** — each address is a `mail_addresses` row (`local_part` on a domain) that points at one mailbox or at one group. A mailbox can have many addresses on any domain (`support@`, `help@`, `contact@` all landing in the same mailbox). A domain's `coverage` (`everyone`, `groups`, or `manual`) controls which people get `<email name>@domain` automatically. Mail to a group address goes to the own inbox of each group member. The compose window's **From** picker lists every address of every mailbox the user is a member of (`useSendableIdentities`); replies use the address the inbound message was delivered to (`mail_messages.delivered_to`). The legacy `mail_mailbox_aliases` table is still accepted from released clients; the server copies each alias into `mail_addresses`.
- **Threaded conversations** — server-side grouping using RFC 5322 `In-Reply-To` and `References` headers, with a normalized-subject fallback. Per-thread read / starred / folder state is **per user**, so shared-mailbox members don't step on each other's read state.
- **Folders** — Inbox, Starred, Sent, Drafts, All Mail, Spam, Trash, Archive. Starred and Sent are flags (`is_starred`, `is_sent`) on `mail_thread_state`, orthogonal to folder; Inbox, Drafts, Trash, Spam and Archive are mutually-exclusive `folder` enum values. A reply keeps its thread's folder and sets `is_sent`; a thread the user starts is filed under `sent`. The Sent views (web list, search, IMAP, folder counts) read `is_sent` and exclude trash and spam. All Mail is a view that ignores folder placement.
- **Unified All Inboxes** — when a user has 2+ mailboxes, a synthetic "All Inboxes" entry tops the sidebar. It lists every Inbox thread of every mailbox, read and unread; its badge counts the unread ones.
- **Address views** — a user whose personal inbox has two or more addresses can turn on address views in **Settings → Account → Email** (`mail_identities.address_views`) and hide single addresses there (`hidden_address_views`). Each visible address then gets its own Inbox view under the personal inbox in the sidebar, with an unread badge (`useAddressViews`), and its own `Addresses/<address>` IMAP folder. A thread is in a view when its `address_keys` (`server/address_keys.go`) hold that address.
- **Email name and Default From** — **Settings → Account → Email** (`settings/AccountEmail.tsx`) shows the user's addresses and lets them pick their Default From address (`DefaultFromPicker`). Only an admin can change a person's email name (`EmailNameForm`, also shown in core's member drawer through `MemberEmailPanel`); the rename moves the inbox's main address to the new name in the same transaction (`server/identity_edits.go`). When an admin renames a user's login and the email name was made from the old username, the address follows the new name, and the old address stays as an added address so mail to it still arrives (`server/username_follow.go`).
- **Rich-text composer** — core's shared Tiptap editor on both platforms (`useMailEditor` → `useRichEditor`; native runs it in a WebView through TenTap), with attachments, inline images via `cid:` rewriting, recipient autocomplete (sources from [Contacts](help://contacts:getting-started) when installed), and drafts saved when the compose window closes.
- **Delivery tracking** — every `mail_messages` row carries a `delivery_status` enum (`draft` | `sending` | `sent` | `delivered` | `bounced` | `spam_complaint`). An outgoing message is stored as `sent`, or `bounced` when the provider rejected every recipient synchronously; Postmark's bounce webhook later sets `bounced` or `spam_complaint`, and its delivery callback sets `delivered_at` without changing the status. No path sets `delivered` on an outgoing message: `delivered` marks a message that an IMAP client APPENDed into a non-Drafts, non-Sent folder, and inbound mail keeps `storeMessage`'s default, `sending`.
- **Privacy-preserving image proxy** — all external images in inbound HTML are rewritten to `/api/mail/image-proxy?token=<auth>&url=<original>`. The proxy fetches images server-side with a 1-hour in-memory cache (500 entries), refuses private IPs (SSRF guard), and caps responses at 10 MB. Senders see your server's IP and not your browser.
- **HTML sanitization** — every inbound HTML body is run through `bluemonday`'s UGC policy with table support enabled, before it touches a client. `<script>`, `<iframe>`, `<form>`, event handlers, and unsafe URL schemes are stripped; tables and inline styles for common elements are preserved so corporate templates still render.
- **Attachment thumbnails** — server-side thumbnail generation via `core/thumbnails` for PDFs, Office docs, EPUBs, and HEIC photos. Plain images get on-demand `?thumb=` via PocketBase. Generated asynchronously on the same hook that fires for new messages.
- **Custom domains** — verify your own domain end-to-end (MX → your provider's inbound host, plus SPF / DKIM / Return-Path for outbound) from the Domains settings screen (Settings → Mail → Domains). A background ticker reverifies pending domains every hour so DNS propagation eventually flips them green automatically.
- **Providers** — **Postmark**: outbound via the REST API, inbound via a per-domain webhook-secret URL, bounce / spam-complaint callbacks via a parallel webhook. **Self-hosted SMTP**: direct-to-MX delivery, inbound via the built-in SMTP listener (gated by `MAIL_INBOUND_SMTP_ENABLED=true`) or an IMAP polling fetcher; bounces come from synchronous 5xx replies. Both implement the `Provider` interface in `server/provider.go`; the choice and its credentials live in the deployment-wide `system_settings` store.
- **IMAP server** (port **993** implicit TLS in prod, `:1143` plain in dev) — full read / state-sync support via `github.com/emersion/go-imap/v2`. IDLE for push, UID validity for offline-safe sync, RFC 5322 message fetch with BODYSTRUCTURE and single-part fetch, namespacing across mailboxes. Outlook, Apple Mail, Gmail, Thunderbird and mobile clients all work.
- **SMTP submission** (port **465** implicit TLS in prod, `:1587` plain in dev) — send via any mail client using TinyCld credentials. Validates the envelope `MAIL FROM` address against its `mail_addresses` row and the user's mailbox membership before submitting to the provider. 25 MB total message size cap.
- **Labels** — colored tags attached to `mail_thread_state` (per user), backed by core's unified `labels` / `label_assignments` collections shared with [Contacts](help://contacts:labels) and other packages.
- **AI classification** — after an inbound message is stored, a background job (`enqueueClassification` in `server/classify.go`) asks core's `tinycld.org/core/classifier` to give it one label from a taxonomy of plain-English rules, separately for each mailbox member who turned it on. It runs only when an admin has turned on the classifier. Each user picks a mode (`off`, `preview`, `labels`, `labels_archive`) and a taxonomy (the org default or their own) in **Settings → Account → AI classification** (`settings/Classification.tsx`); admins edit the org taxonomy in **Settings → Mail → AI classification** (`settings/ClassificationOrg.tsx`). The first stage reads metadata only; the body is sent only when an archive decision needs more confidence. `decideAction` (`server/classify_apply.go`) archives only when the user chose `labels_archive`, the label is archive eligible, the confidence reaches the admin's threshold, the chosen label is the model's own top probability (`ArgmaxMismatch` is false), the message started the thread, and the thread is still in the Inbox. Each result is a core `classifications` row, shown as a chip in the message header (`AiLabelChip`) and in the account panel's recent list. Help topic: `help/ai-classification.md`.
- **Search** — on the mail screen, a live search of `mailproto/messages` (subject, sender, the To line, body and attachment text; not Cc, which the index does not have): whole words, and the start of the last one. The read rules of `mailproto` filter the hits (`server/search-rights.test.ts`; see G220 above for the level `none`). Filters: From, To, Subject, Body (at most 2 of these and the search box), date, mailbox and attachment on the server; the folder on the device. Filters with no word use no search: a live query reads them (`hooks/use-filter-hits.ts`), driven by the state rows for a folder or the starred mail, else by the messages. There the server reads the folder, and only a folder with the attachment filter reads a window. `shared/search-form.ts` makes both plans. Such a list reads one window, but G233 applies to it: a list above 10,000 rows is not reliable, and a reload recovers. When a change comes during a load, or a request fails, TanStack DB reads each row that the filter keeps, and above 10,000 rows the server refuses (`too_many_rows`). A page has 10 hits and a search at most 50, because each hit comes with the texts of its message (G122, G156); a join of two fields and a folder filter read only these. The search is in the address of the list page. Core takes the values of an address out of error reports, and at a sign-out it keeps only the path. In a browser, **Back** can still show an older address: `by` says whose search it is, and another person does not get it. No search palette (G59) and no filter by label (G207).
- **Realtime updates** — message arrivals, read-state changes, and folder moves propagate via PocketBase's built-in collection-realtime subscriptions (`pbtsdb` `useLiveQuery`). IMAP IDLE notifications are dispatched through an internal mailbox-keyed notifier so IMAP clients see new messages within a second.
- **Audit logging** — `mail_domains`, `mail_mailboxes`, `mail_mailbox_members`, `mail_addresses`, `mail_mailbox_aliases`, `mail_messages`, and `mail_thread_state` all register with `core/audit` from `registerShared` in `server/register.go`.
- **Notifications** — one notification of new mail for each person and window of 2 minutes of a mailbox (see [New-mail notification](#new-mail-notification)). Help topic: `help/notifications.md`.
- **Outbound stats** — `registerShared` also registers `sendsSince` (`server/send_gate.go`, which counts `sent` and `bounced` messages since a time) with core's `outboundstats` as `mail`, so the code that composes the app can read how much this deployment has sent.
- **Sender containment** — `registerShared` also registers `ConcentratedSender` and `ContainSender` (`server/sender_containment.go`) with core's `sendercontainment` as `mail`. A caller passes a time window: `sendercontainment.Find` reports the one account that sent at least 80% of the window's hard bounces and spam complaints, when the window holds 5 or more of them, and `sendercontainment.Contain` disables that account and tells the administrators once: a `notify.Administrators` notice of type `mail.sender_contained` to every owner and admin, which links to Settings → Members. The app has no control to re-enable the account; an owner or admin calls core's `POST /api/account/enable`. Soft bounces and unclassified bounces do not count.
- **Read-only package access** — a user whose mail access level is below full (`pkgaccess.CanWrite`) is enforced over the protocol servers as well as REST: SMTP submission refuses at AUTH with `535 Your mail access is read-only; sending is not permitted` (`smtp_session.go`), and IMAP answers STORE / APPEND / EXPUNGE / COPY / MOVE / CREATE / DELETE / RENAME with `NO Your mail access is read-only` (`requireWritable` in `imap_session.go`).
- **Inherited listeners** — the manifest's `ports` field declares `imaps` (993), `submissions` (465), and `smtp` (25), each with the same enable-env and address-override rules `StartIMAPServer` / `StartSMTPServer` / `StartSMTPInboundServer` already read. The supervisor that holds the public ports binds those ports once and passes them down to the server by name; mail checks for an inherited listener under its port's name before binding anything itself, and still terminates TLS/STARTTLS on its own. When the supervisor begins to drain the server, mail stops accepting on these ports at once (a `drainhooks.OnBegin` handler) and lets open sessions finish, and the inbound MX answers `451` (try later) while the server is read-only. Without a supervisor, mail binds the ports itself exactly as before. Separately, `Register` also detects an embedding process via `coreserver.GetEmbeddedContext`: such a process can pass mail pre-opened sockets of its own, in which case mail never binds a port and serves exactly those sockets instead (`server/injected_listeners.go`).

## Automation rules

`server/automation.ts` gives the rules of core one trigger and three actions. The help topic is `help/rules.md`.

- **Trigger `mail:message-received`**, "A message arrives": a create in `mail/arrivals`. Fields: subject, sender, sender name, attachments, receiving address. Extra field: "Sender is in my contacts", from the address lookup of core, for a rule of a person. With no answer there is no field, so a condition on it matches neither way. No rule starts for the verdicts `junk` and `virus`.
- **Actions** `move-to-folder` (archive, trash, spam, inbox), `mark-as-read`, `star-message`. Each one writes the `mailproto/states` row of the message with the rights of the author of the rule at run time. The state is shared by all members of the mailbox. An action writes nothing when the state is as it wants it.
- **Owners:** each member of the mailbox, direct or through a group. A rule of the organization runs one time for each arrival, and changes only mail that its author can change.
- **No loop:** `core:send-email` is refused for an arrival with `is_automatic`. No trigger is on a state of a message.
- **Order:** the actions of the rules of one arrival run one after the other: the rules of the organization by position, then the rules of each person. One slow action delays the rules after it.
- **Audit:** each change of a state by a rule has two rows, but not in the own personal mailbox of the author of the rule. The entry of this package in the audit log of core (`server/automation-audit.ts`) names the author of the rule as the person, with `via` `rule` and `metadata.rule`. The native row of `mailproto` has `actor_kind` `job` and no person (G241).
- **Audit, own personal mailbox:** a rule of its owner gets no entry in the log of core. A rule of another member of that mailbox, or of the organization, gets one, with the name of the owner.
- **An entry that cannot be written** gets no new try: the mail stays changed, and the history of the rule shows the action as failed, which counts toward the 20 failures that turn a rule off.
- **Lost entries:** the mail is changed and has no entry when the server stops after the change and the author then loses the right or the rule is turned off, or after four stops, or when the 8 s of the action end between the two writes, or when the entry fails.
- **History of a rule:** core keeps the values of the fields of the trigger in `core/rule_runs` (newest 200 of each rule), also after the delete of the message. The jobs of core hold these values while they wait. The history of a rule of the organization shows them to owners and admins.

What waits:

| Feature | Waits for |
|---|---|
| "Send a message" and "Forward the message" | G202 |
| "A message bounces" and "I have sent email to the sender" | Outbound delivery of `mailproto` |
| "AI classifies a message" | The AI classification of this package |

## Mounting with IMAP and SMTP

For users connecting Outlook, Apple Mail, Gmail, Thunderbird, or any other standard mail client:

| Protocol | Port (prod) | Encryption  | Auth                       |
|----------|-------------|-------------|----------------------------|
| **IMAP** | **993**     | implicit TLS | Username or own inbox address + password |
| **SMTP** | **465**     | implicit TLS | Username or own inbox address + password |

Mail apps can set themselves up from what the server publishes (`registerClientSetupRoutes` in `server/client_discovery.go`, called from `register.go`):

- **Mozilla autoconfig** (Thunderbird) — `GET /mail/config-v1.1.xml` and `GET /.well-known/autoconfig/mail/config-v1.1.xml`.
- **Outlook Autodiscover** — `POST /autodiscover/autodiscover.xml` and `POST /Autodiscover/Autodiscover.xml`.
- **Apple configuration profile** — `GET /api/mail/mobileconfig` (`server/client_profile.go`). It holds the IMAP and SMTP settings of the user's Default From address, and no password. `POST /api/mail/mobileconfig/token` gives a signed-in user a 10-minute token. The profile link carries this token in its query, because a link that the device opens sends no auth header.

Autoconfig and Autodiscover answer only for a verified domain, and the answer depends on the domain only, so it never tells a caller whether an address exists. The account setting **Settings → Account → Mail apps** (`settings/MailAppSetup.tsx`) shows each user their exact settings and the profile download, plus a QR code that opens the same page on a phone.

Per-client connection walkthroughs (Outlook Windows / macOS, Apple Mail macOS / iOS, the Gmail app on Android, Thunderbird) live in the in-app help topics `mail:imap` and `mail:smtp` — they live there rather than in this README so they stay in sync with what users actually see in those clients.

In dev mode, plain listeners run on `:1143` (IMAP) and `:1587` (SMTP) with optional STARTTLS so curl / openssl-based testing is easy. When a TLS certificate is configured, dev also starts implicit-TLS listeners on `:1993` (IMAP) and `:1465` (SMTP); if one of these ports is taken, the server logs it and keeps the plain listener. Set `IMAP_ENABLED=false` or `SMTP_ENABLED=false` to disable either server.

Listener configuration (environment variables; TLS resolution and binding live in core's `mailproto`):

- **TLS** — IMAP reads `IMAP_TLS_CERT` / `IMAP_TLS_KEY`; SMTP submission reads `SMTP_TLS_CERT` / `SMTP_TLS_KEY` and falls back to the IMAP pair; the port-25 listener reads `SMTP_INBOUND_TLS_CERT` / `SMTP_INBOUND_TLS_KEY` and falls back to the SMTP pair. With no cert files, autocert (`AUTOCERT_ENABLED=true` + `PRIMARY_DOMAIN`) is used. In production, IMAP and SMTP submission refuse to start without TLS (set `IMAP_ENABLED=false` / `SMTP_ENABLED=false` to run without them).
- **Addresses** — `IMAPS_ADDR` (default `:993`), `IMAP_ADDR` (dev plain, `:1143`), `SMTPS_ADDR` (default `:465`), `SMTP_ADDR` (dev plain, `:1587`), `SMTP_INBOUND_ADDR` (default `:25`, with `MAIL_INBOUND_SMTP_ENABLED=true`).
- **Other** — `IMAP_INSECURE_AUTH=true` / `SMTP_INSECURE_AUTH=true` allow AUTH without TLS (always allowed in dev); `SMTP_DOMAIN` is the name the submission server announces (default `localhost`); `SMTP_PUBLIC_HOSTNAME` is the name the port-25 listener announces.

## Theory of operations

The short version: every message is a `mail_messages` row owned by a `mail_threads` row owned by a `mail_mailboxes` row owned by a `mail_domains` row — the process is one deployment, so nothing sits above the domain. Every address is a `mail_addresses` row that maps `(local_part, domain)` to a mailbox or a group; the server reads this one table to route, send, and log in. Per-user state (read, starred, folder, labels) is a separate `mail_thread_state` row per `(thread, user)` (unique index). The mail provider is either Postmark (an HTTP API for outbound and a pair of webhooks for inbound + bounces) or self-hosted SMTP (direct delivery; the built-in listener or the IMAP fetcher for inbound). IMAP and SMTP are network servers wrapping the same collections.

```
┌──────────────────────────────────────────────────────────────────────┐
│  Client (React Native / web)                                         │
│                                                                      │
│   Sidebar  ThreadList  ThreadView  Compose  ProviderSettings         │
│                       │                                              │
│                       ▼                                              │
│   pbtsdb useLiveQuery  +  useLabels / useLabelMutations (core)       │
│                       │                                              │
│                       ▼                                              │
│   PocketBase REST + realtime subscriptions ──────┐                   │
└──────────────────────────────────────────────────┼───────────────────┘
                                                   │
┌──────────────────────────────────────────────────┼───────────────────┐
│  Server (Go, PocketBase + tinycld.org/core)      │                   │
│                                                  ▼                   │
│   Collections                                                        │
│     mail_domains, mail_mailboxes, mail_mailbox_members,              │
│     mail_addresses, mail_identities, mail_mailbox_aliases,           │
│     mail_threads, mail_messages, mail_thread_state,                  │
│     mail_imap_mailbox_state, mail_folder_counts,                     │
│     mail_correspondents, fts_mail_threads, fts_mail_messages         │
│                                                                      │
│   Hooks (register.go + the files it calls)                           │
│     OnRecordAfter*(users):        ensureIdentity on create and on    │
│                                   guest promotion (identities.go)    │
│     OnRecordDelete(users):        delete personal mboxes (lifecycle) │
│     OnRecordAfterDelete(users):   reap orphan personal mboxes        │
│     OnRecordCreate(mail_domains): auto-generate webhook secret       │
│     OnRecordAfter*(mail_mailbox_aliases): mirror to mail_addresses   │
│     OnRecordAfter*(mail_threads):  sync fts_mail_threads             │
│     OnRecordAfter*(mail_messages): sync FTS + thumbnails +           │
│                                    IDLE notifier + notify batch      │
│     OnRecordAfterUpdate(mail_thread_state): IDLE notifier            │
│                                                                      │
│   API endpoints (register.go + client_discovery.go)                  │
│     POST  /api/mail/send                          (auth)             │
│     POST  /api/mail/draft                         (auth)             │
│     GET   /api/mail/search                        (auth, FTS)        │
│     POST  /api/mail/domains                       (auth, admin/owner)│
│     POST  /api/mail/domains/{id}/verify           (auth, admin/owner)│
│     GET   /api/mail/domains/{id}/webhook-urls     (auth, admin/owner)│
│     POST  /api/mail/inbound/{token}               (webhook secret)   │
│     POST  /api/mail/bounces/{token}               (webhook secret)   │
│     GET   /api/mail/image-proxy?token=...&url=... (auth via token)   │
│     GET   /api/mail/mobileconfig          (auth or profile token)    │
│     POST  /api/mail/mobileconfig/token    (auth)                     │
│     GET   /mail/config-v1.1.xml           (public, autoconfig)       │
│     GET   /.well-known/autoconfig/mail/config-v1.1.xml   (public)    │
│     POST  /autodiscover/autodiscover.xml  (public, Outlook; also     │
│           /Autodiscover/Autodiscover.xml)                            │
│                                                                      │
│   IMAP server                                                        │
│     :993  implicit TLS (prod) / :1143 plain (dev)                    │
│     Login → davauth.VerifyCredentials (authidentity: addressOwner)   │
│     IDLE supported; UID validity per mailbox                         │
│                                                                      │
│   SMTP submission server                                             │
│     :465  implicit TLS (prod) / :1587 plain (dev)                    │
│     Login → same; MAIL FROM address check                            │
│     25 MB max message; SMTPUTF8                                      │
│                                                                      │
│   Background loops                                                   │
│     startDomainReverifyLoop  (hourly re-verify of pending domains)   │
│     startMailBatcher         (per-user new-mail digest every 2 min)  │
│     startIMAPFetchers        (IMAP-poll inbound, self-hosted SMTP)   │
└──────────────────────────────────────────────────────────────────────┘
```

### Collection layout

```
mail_domains
  domain, webhook_secret, verified + per-check *_verified flags,
  verification_details (json), coverage ('everyone'|'groups'|'manual'),
  coverage_groups (relation list), rank, provider_domain_metadata (json),
  last_checked_at
mail_mailboxes
  domain, address (local part), display_name, type ('personal'|'shared'), name,
  created_by (server-owned)
  (domain + address are also stored as the mailbox's primary mail_addresses row)
mail_mailbox_members
  mailbox, user, group, role ('owner'|'member')
  UNIQUE(mailbox, user, group)
  (a person row has user only; a group grant has group only; a derived row,
   one per group member, has both)
mail_addresses
  local_part, domain, mailbox | group (exactly one), source ('manual'|'rule'),
  is_primary, via_group
  UNIQUE(local_part, domain)
mail_identities
  user, inbox (personal mailbox), email_name, default_from (address),
  retired, address_views, hidden_address_views
  UNIQUE(user), UNIQUE(inbox), UNIQUE(email_name)
mail_mailbox_aliases
  mailbox, address (local part)   (legacy; mirrored into mail_addresses)
mail_threads
  mailbox, subject, snippet, latest_date, message_count, participants,
  has_attachments, has_draft, address_keys
mail_messages
  thread, sender_*, recipients_*, subject, snippet, date, body_html (file),
  raw_headers (file), imap_uid, has_attachments,
  attachments (file list), attachment_thumbnails (file list),
  attachment_thumbnail_map (json),
  attachment_names (json: stored file name → the name it was
  attached under; PocketBase rewrites stored names past recovery),
  cid_map (json), delivery_status, message_id, in_reply_to,
  total_size, alias (legacy relation, nullable),
  delivered_to (address an inbound copy arrived through, nullable),
  sent_from (address a sent message went out as, nullable),
  sent_by (server-owned), provider_message_id, delivered_at,
  bounce_class ('soft'|'hard'|'complaint'), bounce_reason, is_auto_submitted
mail_thread_state
  thread, user, folder ('inbox'|'sent'|'drafts'|'trash'|'spam'|'archive'),
  is_read, is_starred, is_sent, address_keys,
  mailbox + latest_date (copied from the thread; server-owned)
  UNIQUE(thread, user)
  (labels live in core's unified label_assignments, not a field here)
mail_imap_mailbox_state
  mailbox, uid_validity, uid_next   (one row per mailbox; UNIQUE(mailbox))
mail_correspondents
  user, email, last_sent   (addresses each user has sent to; server-written only;
                            UNIQUE(user, email))
fts_mail_threads
  FTS5 virtual table mirroring mail_threads (subject, snippet, participants)
fts_mail_messages
  FTS5 virtual table mirroring mail_messages (subject, snippet, sender_name, sender_email, body_text)
mail_folder_counts
  base collection: one row per (user, mailbox) with inbox / inbox_total /
  archive / drafts / sent / starred / trash / spam / total counts, plus
  inbox_by_address (JSON: {unread, total} inbox counts per address)
```

The folder-counts collection (`1830000013_folder_counts_table.js`, which replaces the earlier `1830000000_create_mail_folder_counts_view.js` view) is what the sidebar's per-folder badge numbers query — a single aggregated row per user × mailbox, so the sidebar doesn't run separate filtered counts per mailbox. A Go hook (`registerFolderCountHooks` in `server/folder_counts.go`) recomputes the row on every `mail_thread_state` create, update, or delete, and on a `mail_identities` update that changes the address views, so realtime keeps the badges current. `useMailboxFolderCounts` exposes every column, including `archive`, `inboxTotal`, and `total`; the sidebar shows folder badges for Inbox (unread), Drafts, Spam, and Trash, plus unread badges on "All Inboxes" and on each per-address view (from `inbox_by_address`), and the per-folder totals feed the thread list's page indicator.

### Threading

`findOrCreateThread(mailboxID, subject, inReplyTo, references)` in `store.go` is the single entry point. The matching priority:

1. If `In-Reply-To` is set, look up an existing message with that `message_id`; if found, return its thread.
2. Otherwise walk the `References` chain from newest to oldest, returning the first thread that has a matching message.
3. Otherwise, if the subject carried a `Re:` / `Fwd:` / etc. prefix, normalize it (strip the prefix) and look up the most recent thread in the same mailbox with the same normalized subject; if found, return it. A subject with no such prefix skips this step.
4. Otherwise create a fresh thread.

Two unrelated emails with the same subject won't merge as long as one of the first two strategies fires — which is true for any reply-driven conversation. The subject-match fallback is the only path that can produce false-positive merges; it has no recency window, so a `Re:` to an old subject joins the newest thread with that subject regardless of age. It only runs for a prefixed subject, so a fresh message with a plain subject always starts a new thread.

### Inbound flow

A message arrives at `support@example.com` (Postmark path shown; the self-hosted provider's port-25 listener and IMAP fetcher join at step 4 with the same normalized `InboundMessage`):

1. **DNS / Postmark** — `example.com`'s MX records point at `inbound.postmarkapp.com`. Postmark accepts the message.
2. **Postmark webhook** — Postmark POSTs the parsed JSON to `/api/mail/inbound/{webhook_secret}` on your TinyCld instance, where the secret is the 32-character hex `webhook_secret` stamped onto `mail_domains` at creation time.
3. **Auth** — TinyCld's handler validates the secret via `isValidDomainWebhookSecret` (looks up the domain whose secret matches). Note: the URL itself is the credential — there's no signature, because Postmark uses URL-based auth for inbound webhooks.
4. **Parse** — `provider.ParseInbound(body)` produces a normalized `InboundMessage` with sender, recipients, subject, headers, HTML / plain bodies, and attachments.
5. **Resolve recipients** — `routeInbound` (`server/inbound_routing.go`) takes the envelope recipient first, then each `To`, then each `Cc` (`routingRecipients`, each address once). It removes a plus tag, then resolves each address through its `mail_addresses` row (`deliveryTargets`). An inbox address gives that inbox. A group address gives the own inbox of each group member. An inbox that two recipients reach stores one copy, and that copy records the first matching address in `delivered_to`. When no copy is stored and a recipient is unknown, the webhook answers 403 `No mailbox for recipient(s): …`, so the provider bounces the message; the port-25 listener refuses an unknown recipient at RCPT with `550 5.1.1 No such mailbox`. When at least one copy is stored, the unmatched recipients are logged and skipped. A failed lookup is a storage failure. The webhook answers 500, so the provider retries, when nothing was stored or the message has a `Message-ID` (`retryIsSafe`: the retry skips the copies already stored). When some copies were stored and the message has no `Message-ID`, a retry would duplicate them, so the webhook answers 200 and logs the failure.
6. **Store** — `processInboundForMailbox` (`endpoints_inbound.go`) stores each mailbox's copy in one transaction. A message whose `Message-ID` the mailbox already holds is skipped; if that copy is one the mailbox sent to itself, the thread is filed into every member's Inbox instead (`fileIntoInbox`). Otherwise it calls `findOrCreateThread`, creates a `mail_thread_state` row for every member of the mailbox with `folder='inbox'`, `is_read=false` (`ensureThreadState`), then `storeMessage` inserts the `mail_messages` row into that thread and persists the attachments (one PB file per attachment), and `updateThreadMetadata` updates the thread's message count, snippet, latest date and participants.
7. **Sanitize** — the HTML body is run through `sanitizeEmailHTML` (bluemonday UGC + tables + cid scheme) before persistence. Plain-text version is kept verbatim.
8. **CID rewriting** — `buildCIDMap` zips each attachment's `Content-ID` header (normalized to strip angle brackets and `cid:` prefix) with its stored filename, persisted on `mail_messages.cid_map` as JSON. The client uses this map to rewrite `<img src="cid:...">` to actual file URLs at render time.
9. **Post-hooks** — FTS sync, attachment thumbnail generation (the after-create hook's `startAttachmentThumbnails` → `generateAttachmentThumbnails` via `core/thumbnails`), IMAP IDLE notifier ping for any connected IMAP clients of this mailbox, and buffered notification dispatch.

### Outbound flow

Composing a message in the web UI:

1. Closing the compose window with a non-empty body POSTs to `/api/mail/draft` (`handleClose` in `ComposeWindow.tsx`). The handler upserts a `mail_messages` row with `delivery_status='draft'`. A draft that is already stored (the request names its record id) is updated in place. A new draft calls `findOrCreateThread` with the subject only (no `In-Reply-To` or `References`), so it joins an existing thread only through the prefixed-subject fallback; otherwise it gets a fresh thread.
2. Hit Send → `POST /api/mail/send`. The handler validates: the To list is non-empty, the user is a member of the From mailbox, the From address belongs to that mailbox (`resolveSendAddress`: the `from_address_id` row, else a legacy `alias_id` from a released client, else the mailbox's default address), and the message size is under 25 MB. Then `checkSendAllowed` (`server/send_gate.go`) runs before the provider is called, on every send path (REST, SMTP submission, rule actions). It refuses: more than 100 recipients; a sending domain whose SPF, DKIM or Return-Path is not verified (the refusal names the missing records); a send over the hourly ceiling, when one is set; a send over the daily limit (`mail.max_sends_per_day` on a standalone deployment; it resets at midnight UTC); and any send when a count cannot be computed (the gate fails closed).
3. The send handler calls `provider.Send(message)` first — for Postmark, this is `POST /email` with subject, body, recipients, attachments base64-encoded. No `mail_messages` row is written before this call.
4. On success, the provider returns a `MessageID`. The handler then finds-or-creates the thread and stores the `mail_messages` row with that `message_id` and a `delivery_status` from `deliveryStatusForResult`: `sent`, or `bounced` when the provider rejected every recipient synchronously (per-recipient rejections are recorded in `bounce_reason` either way).
5. Postmark eventually POSTs delivery, bounce, or spam-complaint callbacks to `/api/mail/bounces/{webhook_secret}`. The handler (`applyDeliveryEvent` in `server/delivery_events.go`) looks up the message by `provider_message_id` or `message_id`. A delivery sets `delivered_at` and leaves `delivery_status` unchanged, except that a delivery for a message already `bounced` or `spam_complaint` is dropped and does not set `delivered_at`; a bounce or spam complaint sets `delivery_status` to `bounced` or `spam_complaint`, plus `bounce_class` and `bounce_reason`.
6. If `provider.Send` fails synchronously, nothing is stored and the API returns the error to the client (so the Send button shows the failure). The synchronous send path never leaves a message in `sending`.

### SMTP submission server

`server/smtp_server.go` drives core's `tinycld.org/core/mailproto` transport (`mailproto.StartSMTP` owns the TLS policy, bind, and `go-smtp` server); mail supplies only the backend. The session backend (`smtp_session.go`):

- **AUTH** validates username + password via core's `davauth.VerifyCredentials`. The account email is not a sign-in name. An address of the user's own inbox is accepted as the user name too: mail registers `addressOwner` (`address_owner.go`) with core's `authidentity` registry, which the web sign-in screen also asks. AUTH then refuses a user whose mail access is read-only with `535 Your mail access is read-only; sending is not permitted`.
- **MAIL FROM** answers `451 Mail service is restarting; try again later` while the server is read-only, so the client keeps the message and retries (the port-25 listener does the same). Then it validates the envelope sender: a failed address lookup answers `451 Temporary failure looking up the sender address; try again later`, and the address must resolve to an inbox's `mail_addresses` row through `resolveAddress` (`addresses.go`), else `550 Sender address not recognized`. A group address never resolves, because a group cannot send. The authenticated user must also be a member of that mailbox, else `550 Not authorized to send from this address`.
- **RCPT TO** requires a prior AUTH (`530`) and MAIL FROM (`503`), rejects an address without `@` (`553 Invalid recipient address`), and caps the envelope at 100 recipients (`452 Too many recipients`). Recipient validity beyond that is the provider's job, not ours.
- **DATA** parses the incoming RFC 5322 message. It does not validate the message's `From:` header — it **replaces** it, building the outgoing From with `formatFromAddress` (`send_address.go`) from the mailbox's `display_name` plus the `local_part` and domain of the address MAIL FROM resolved, so sender identity is consistent across channels. The stored copy records that address in `sent_from`. `To` / `Cc` come from the headers; any envelope recipient not in those headers becomes `Bcc`.
- Hands the message off to the same `provider.Send` path as the web UI.

The 25 MB limit on submission is `mailproto.StartSMTP`'s default `MaxMessageBytes` (mail passes no override); `smtp_inbound_server.go` sets the same `smtp.Server.MaxMessageBytes = 25 << 20` on the port-25 inbound listener, and the REST paths bound it via `ParseMultipartForm(25 << 20)` in `endpoints_send.go` and `endpoints_draft.go`. UTF-8 (`SMTPUTF8`) and 60-second read / write timeouts are set by `mailproto`.

### IMAP server

`server/imap_server.go` drives core's `tinycld.org/core/mailproto` transport (`mailproto.StartIMAP` owns TLS, bind, serve, and shutdown); mail supplies only the session factory, touching `imapserver` just for the session type. Per-session state lives in `imapSession` (`imap_session.go`):

- **LOGIN** — same auth as SMTP. Loads the user's `mail_mailbox_members` rows (membership points at `users` directly, so this is one query), resolves the user's read-only verdict once per session, then materializes the folder namespace. A user with one mailbox sees plain folder names (`INBOX`). A user with two or more mailboxes sees each mailbox's folders prefixed with its friendly name (its `name`, falling back to `display_name`, then `address@domain`) — e.g. `Acme Corp/INBOX`.
- **LIST** — returns the standard set: `INBOX`, `Sent`, `Drafts`, `Trash`, `Spam`, `Archive`, `Starred`, `All Mail`, with the appropriate `\Sent` / `\Drafts` / `\Trash` / `\Junk` / `\Archive` / `\Flagged` / `\All` special-use flags. When the user has address views on (`mail_identities.address_views`), the personal inbox also lists one `Addresses/<address>` folder per visible address, if it has two or more. A message cannot be copied, moved or appended into these folders. The user's labels are listed as `Labels/<name>` folders; copying a message into one adds the label, and `CREATE`, `DELETE` and `RENAME` work only on `Labels/<name>` folders, where they create, delete or rename a shared (org) label. The `labels` collection rules decide who may do that, the same as in the web app: only an owner or admin manages a shared label, so anybody else gets `NO [NOPERM]`. A label the list rule hides from the caller is answered as if it did not exist: `DELETE` and `RENAME` get `NO [NONEXISTENT]`, and `CREATE` gets the create rule's `NO [NOPERM]`, the same answer as for a new name. `DELETE` and `RENAME` look up only shared labels, so a `Labels/<name>` folder that only the caller's own personal label backs gets `NO [NONEXISTENT] Label not found`, for owners and admins too; personal labels are deleted and renamed in the web app. The `Labels/<name>` folders a user lists and files into are the labels the `labels` list rule shows them: shared labels and their own, and none for a guest. A system folder cannot be deleted or renamed.
- **SELECT** — opens a mailbox/folder, returning UID validity and UID next. UID validity and the next-UID counter live on `mail_imap_mailbox_state`, keyed per-mailbox (one row per `mail_mailboxes` record, regardless of how many members it has). UID assignment is one SQL statement (`bumpUIDNext` in `imap_uid.go`: `UPDATE … SET uid_next = uid_next + 1 … RETURNING`). No Go lock is held; SQLite's single write connection keeps UIDs monotonic under concurrent inbound writes.
- **STORE / APPEND / EXPUNGE / COPY / MOVE / CREATE / DELETE / RENAME** — gated by `requireWritable`: a read-only user gets a `NO Your mail access is read-only` instead of a silent no-op. While the server itself is read-only (waiting to be replaced), every user gets `NO [UNAVAILABLE] The server is updating; try again in a moment` (`errServerReadOnly`).
- **FETCH** — converts `mail_messages` rows to RFC 5322 bytes on the fly via `imap_rfc5322.go`. This is the only place TinyCld emits raw RFC 5322 — internally everything is structured fields. BODYSTRUCTURE and every BODY section (a part by number, a header, a text, a partial range) are read from that one built message. Each build of a row gives the same bytes: the multipart boundaries are fixed per record and the date is the stored date. A mail client fetches a large message in pieces, one FETCH each, and the pieces must join. Attachments carry the name they were attached under (`attachment_names`).
- **IDLE** — the session subscribes to a per-mailbox channel via `idleNotifier(app)` (in `imap_notifier.go`), the core `mailproto.IdleNotifier` attached to the PocketBase app. When the package-level hooks see a new `mail_messages` row or a `mail_thread_state` change for a mailbox, they call `idleNotifier(app).Notify(mailboxID)`, which wakes up every IDLE'd session subscribed to that mailbox and dispatches an `EXISTS` / `EXPUNGE` / flag-update untagged response.

### Domain verification

`mail_domains` has a `verification_details` JSON column with three sub-results: MX, Provider, and Outbound (which itself splits SPF / DKIM / Return-Path), plus top-level `ProviderConfigured` and `ProviderName` fields. `handleVerifyDomain` (`endpoints_verify_domain.go`) calls `verifyDomainRecord` (`domain_verify.go`), which runs the checks in sequence:

- **MX** — `net.LookupMX(domain)`. When the `mail.inbound_mx_host` system setting is set, it is the expected target for every provider and mode, IMAP-poll included. Otherwise the target is `inbound.postmarkapp.com` (Postmark) or the provider's public hostname (self-hosted SMTP, built-in listener mode). With no expected target (IMAP-poll mode without the setting, or no provider) the check passes without a lookup.
- **Provider** — asks the configured provider (`CheckInboundDomain`) to confirm that inbound is configured for this domain. When the `mail.inbound_mx_host` system setting is set, this check passes without asking the provider.
- **Outbound** — reads the provider's domain record (`maildomains.Current().GetDomain`) and copies its SPF, DKIM, and Return-Path verified flags. It also records `Enrolled` (`yes` / `no` / `unknown`). It does no DNS lookups of its own.

Per-domain verify runs are serialized via `verifyLocks` so the user-triggered Verify and the hourly background tick can't race.

`startDomainReverifyLoop` runs every hour: lists every `mail_domains` row where `verified`, `spf_verified`, `dkim_verified` or `return_path_verified` is false, and re-runs verification. `verified` covers receiving only (MX and Provider pass and the provider enrollment is not `no`), so a domain that receives but cannot send yet is re-checked too. The result is persisted back to `verification_details`. So DNS records that propagate slowly eventually flip the row green without user intervention.

### Image proxy

`mail.imageToken` has no rate limit: only a person who reads the mailbox can call it in a loop.

The proxy endpoint at `/api/mail/image-proxy` is auth-gated by a *query token*, not a header — sandboxed iframes used for rendering HTML email bodies can't send custom headers. The token is a PocketBase auth token resolved via `app.FindAuthRecordByToken`; same token your web client already has.

The proxy validates the requested URL:

- Scheme must be `http` or `https`.
- Hostname must not resolve to a private / loopback IP (`isPrivateHost`, RFC 1918 + 100.64.0.0/10 + IPv6 ULA + link-local) — prevents using the proxy as an SSRF probe of internal services.
- Response must be under 10 MB.
- Follows at most 3 redirects.
- 15-second per-request timeout.

A 500-entry in-process cache (when full, expired entries are dropped first, then an arbitrary one) keys on the full upstream URL with a 1-hour TTL; cache hits don't re-fetch upstream. The cache is process-local — clustering would need a shared cache backend.

### New-mail notification

`server/notify.ts`. The job that writes the arrival of a message opens a window of 2 minutes for its mailbox, so nothing runs in the transaction of a delivery. The window is a delayed job: it stays over a stop of the server (`server/notify-restart.test.ts`). At its end, each member of the mailbox, direct or through a group, gets one notification of the type `mail_new_message`: one mail gives its sender and subject and a link to the message, more mails give their number, the name of the mailbox and a link to its inbox, with no sender. A message gives none when it then is not in the inbox, is read, is marked as deleted, is junk or a virus, or is gone, and a person gets none of a mail from one of their own addresses. A message that arrives more than 6 hours after its `received_at` is an import, and gives none. So after a stop of the server of more than 6 hours, mail of that time gives none. More than 500 mails in one window give two notifications.

Core asks at the time of the delivery if the person can read the message, refuses a disabled person and the level `none`, and has the switch of the type (**Settings → Notifications**). **Settings → New mail notices** has one choice more, known senders only (`mail/settings`). It asks the address books of core; with none, each sender is known. Those people get their notification from jobs of 10 people each.

Measured on a busy development machine, 100 members and 200 mails of 200 senders in one window, with no address book: the window job 16 ms, and with known senders only for all members 10 jobs of 0.6 to 1.0 s each (one job did it all in 7.8 s, and a run has 10 s). With the address book of `contacts`, 10 members and 200 senders in one window (2,000 lookups, none known): all jobs of the window 0.5 s.

`mail/notices` holds the messages of an open window, and then one row for each record of a notification, with its users: the message of a notification of one mail, and the mailbox for many mails. A person who loses the mailbox loses its notifications, and so does everyone when the mailbox is deleted. A person who becomes a guest, or gets the level `none`, keeps the notifications that they have. When one message is deleted for good and its mailbox stays, a `before` hook of the delete enqueues a job of that mailbox that takes its notification, and one that takes its arrival row. They are no `after` hooks: those store one run for each deleted message, and the runs of a large mailbox hold each later `after` hook back. The delete of a mailbox enqueues neither. A daily job also takes the notifications from a person who is no longer a member, in case the job of the removal (10 attempts) failed for good. A row of `mail/notices` lives as long as its notification, and core keeps a notification with no age limit.

A job of this package has ids only. The job of core that delivers a notification of one mail (`mail.notify.deliver`) has its sender and subject. When it fails for good, the server keeps them for the time of `--failed-job-retention-days` (7 days by default), also after the message is deleted. No function or route gives out the payload of a job; the operator of the server can read it.

A locked phone can show the title and the body, so the sender and the subject, as the phone is set up. The app showed the same before.

### Cross-package coupling

- **Contacts (optional)** — when installed, the composer's recipient autocomplete queries the user's own `contacts` for matching names / emails. If Contacts isn't installed, the composer offers no suggestions. On the server, mail asks core's `addressbook` registry, never the `contacts` collection, for the `sender_in_contacts` rule field and the `important_only` notify mode; with no address book installed, every sender is unknown.
- **Drive (optional)** — the attachment preview shows the actions other packages register with core's preview-action registry (`getPreviewActionFactories` in `AttachmentStrip.tsx`). When Drive is installed, this adds **Save to Drive**. Diverting large attachments (>25 MB) to Drive automatically is not implemented.

Mail itself doesn't require any other package; it works standalone.

## Platform support

| Feature                              | Web | iPad |
|--------------------------------------|-----|------|
| Read / list / view threads           | ✅  | ✅   |
| Compose / reply / forward            | ✅  | ✅   |
| Attachments                          | ✅  | ✅   |
| Inline images                        | ✅  | ✅   |
| Star / archive / trash / move        | ✅  | ✅   |
| Labels                               | ✅  | ✅   |
| FTS search + advanced filters        | ✅  | ✅   |
| Provider / domain / mailbox settings | ✅  | ✅ (admin/owner) |
| Realtime / IDLE updates              | ✅  | ✅   |
| IMAP connection                      | OS-native (Outlook, Apple Mail, Gmail, Thunderbird) | — |
| SMTP submission                      | OS-native | — |
| Keyboard shortcuts                   | ✅  | external keyboard only |

iPhone (small phone screens) isn't supported yet.

## Server package layout

```
server/
    register.go                Register(app) — registries, hooks, endpoints, listener selection
    injected_listeners.go      hosted mode: serve the supervisor-injected IMAP / submission / MX sockets (external TLS)
    identities.go              mail_identities: personal inbox + email name for each non-guest user
    identity_edits.go          Default From, address views, and email-name edits on mail_identities
    lifecycle.go               delete / reap personal mailboxes when a user is deleted
    mailbox_owner_guard.go     a shared mailbox never loses its last owner
    oauth_scopes.go            mail:read / mail:send via oauth.RegisterPackage
    provider.go                Provider interface
    postmark.go                Postmark provider (REST + webhooks)
    smtp_provider.go           self-hosted SMTP provider (direct-to-MX delivery)
    smtp_inbound_server.go     port-25 inbound listener (MAIL_INBOUND_SMTP_ENABLED)
    imap_fetcher.go            IMAP polling fetcher for inbound (self-hosted provider)
    noop.go                    no-op provider for tests / unconfigured deployments
    addresses.go               mail_addresses hooks, resolveAddress, legacy alias mirroring
    aliases.go                 verifyAliasBelongsToMailbox (legacy alias_id on send)
    rule_addresses.go          reconciler for the addresses a domain's coverage gives (source = 'rule')
    group_addresses.go         group addresses + deliveryTargets (group fan-out)
    mailbox_member_groups.go   groups as shared-inbox members (core groups grant table)
    send_address.go            resolveSendAddress, default From address, formatFromAddress
    inbound_routing.go         routingRecipients, routeInbound
    address_owner.go           addressOwner: authidentity resolver, own-inbox address → user (sign-in, IMAP, SMTP)
    client_discovery.go        Mozilla autoconfig, Outlook Autodiscover, profile routes
    client_profile.go          Apple configuration profile + profile token
    store.go                   findOrCreateThread, storeMessage
    correspondents.go          mail_correspondents: addresses each user has sent to
    sanitize.go                bluemonday HTML sanitization, plain-text extraction
    attachment_names.go        attachment_names: each stored file's attached name
    cid_rewrite.go             Content-ID normalization, cid_map builder
    thumbnails.go              attachment thumbnail generation
    domain_verify.go           MX / provider / SPF / DKIM / Return-Path checks
    domain_verify_ticker.go    hourly background reverify loop
    search.go                  fts_mail_threads / fts_mail_messages sync + query helpers
    search_source.go           source for core's federated /api/search
    automation.go              workflow-rules trigger filters + owner resolver
    automation_actions.go      workflow-rules action handlers
    automation_classified.go   mail:message-classified trigger, sender-fact extra fields, classified send guard
    classify.go                AI classification: background job per inbound message, groups members by taxonomy
    classify_apply.go          decideAction / applyAction: label, and archive only when every guard holds
    classify_prefs.go          per-user classifier mode + taxonomy (user_preferences), org/personal classifier_labels
    sender_facts.go            senderFacts: has-sent-to and in-contacts facts for the classifier and rules
    mail_loops.go              isAutoSubmitted, rule-send headers, automatic-mail send guard
    send_gate.go               checkSendAllowed: abuse gate before every provider send (recipient cap, domain authentication, hourly / daily limits)
    sender_containment.go      ConcentratedSender / ContainSender: find the one account behind most recent delivery failures, disable it, tell the admins (offered through core's sendercontainment registry)
    sent_by_guard.go           mail_messages.sent_by is server-owned on API writes
    send_draft.go              loadSendDraft: the draft a send resumes, and its attachment names
    delivery_events.go         applyDeliveryEvent: delivery / bounce / complaint → mail_messages (also core's deliveryevents sink)
    bounce_classify.go         classifyBounce: provider bounce type → soft / hard / complaint
    endpoints_add_domain.go    /api/mail/domains: enroll with the provider, then create the mail_domains row
    mail_domains_guard.go      server-owned mail_domains fields (provider metadata, verified flags)
    mail_domains_removal.go    releases a deleted domain at the provider
    smtp_registrar.go          SMTPRegistrar: self-hosted counterpart of the Postmark domain registrar
    group_coverage.go          group membership for 'groups' domain coverage
    mailbox_creator_guard.go   mail_mailboxes.created_by is server-owned
    member_backfill.go         a new mailbox member gets state rows for existing threads
    member_jobs.go             limiter for member backfill and access-cleanup jobs
    offboard.go                settles mailbox ownership and deletes the personal inbox when a user is offboarded
    username_follow.go         moves a user's address when an admin renames their login (old address kept)
    folder_counts.go           mail_folder_counts recompute hooks, inbox_by_address
    address_keys.go            address_keys on threads (address views)
    thread_owned_fields.go     server-owned mail_threads columns on API writes (a member may fill an empty snippet)
    thread_state_sync.go       copies mailbox / latest_date / address_keys from thread to state rows
    drain_listeners.go         closes the IMAP / submission / inbound listeners when a drain begins
    endpoints_send.go          /api/mail/send
    endpoints_draft.go         /api/mail/draft
    endpoints_search.go        /api/mail/search (FTS + advanced filters) + SearchMail
    endpoints_inbound.go       /api/mail/inbound/{token}
    endpoints_bounce.go        /api/mail/bounces/{token}
    endpoints_verify_domain.go /api/mail/domains/{id}/verify (webhook-urls is inline in register.go)
    endpoints_image_proxy.go   /api/mail/image-proxy
    imap_server.go             :993 / :1143 startup
    imap_session.go            per-connection state, LOGIN, namespacing, read-only guard
    imap_folders.go            INBOX / Sent / Drafts / Trash / Spam / Archive / Starred / All Mail, Labels/<name>, Addresses/<address>
    imap_notifier.go           idleNotifier(app) — IDLE pub/sub
    imap_uid.go                UID validity / UID next per mailbox
    imap_rfc5322.go            builds RFC 5322 messages for FETCH; holds parseRFC5322, which IMAP APPEND, SMTP submission and SMTP inbound use
    mimetree.go                readTree: salvages a MIME tree from any input (own header parser, boundary splitter and lenient decoders)
    bodystructure.go           RFC 8621 parseStructure, and flatten onto storedMessage
    parsereport.go             what parsing salvaged, and the structure-only log line
    testdata/corpus/           the vendored corpus that gates the parser; refresh it with `go run ./testdata/corpus/tools/fetch`
    testdata/fuzz/             seed corpus for FuzzParseRFC5322
    smtp_server.go             :465 / :1587 startup
    smtp_session.go            AUTH (incl. read-only refusal), MAIL FROM address check, DATA → Send
    notify_batcher.go          buffered new-mail notification batcher (2 min tick)
    auth.go                    mailbox-membership and admin-role checks
    thread_markers.go          has_draft / has_attachments thread markers
    api/                       request / response payload contract (generated into @tinycld/app-generated/mail-api)
```

The listing above is a guide; `ls server/` is the source of truth. Go module: `tinycld.org/packages/mail`. Imports `tinycld.org/core/{audit,notify,oauth,quota,search,thumbnails,…}` via the go.work the generator writes.

## Client package layout

```
manifest.ts                package manifest (repo root — routes, nav, sidebar, slots,
                           sidebarContributions, setupSteps, settings, accountSettings,
                           systemSettings, migrations, collections, help, notifications,
                           notificationTypes, seed, search, automation, server, ports,
                           payloads, cli, repository, recordLabels, peerVersions)
tinycld/mail/
    sidebar.tsx            All Inboxes + per-mailbox sections + labels + Rules + Help links
    collections.ts         pbtsdb registration for the eleven mail_* collections (labels come from core's useLabels)
    types.ts               MailSchema (merged into MergedSchema)
    seed.ts                sample data
    search-adapter.ts      federated-search adapter (manifest `search.adapter`)
    automation.ts          workflow-rules trigger + action definitions
    notify-events.ts       user-facing notification events + their toast policy (manifest `notifications.events`)
    classifier/            AI classification: taxonomy presets, per-user prefs, recent-classification query, display text
    lib/                   thread-list query, thread folder, spam toolbar item, email frame height, monospace font
    styles/editor.css      composer editor styles (web; imported by useMailEditor.web)
    setup/                 setup-wizard steps: EmailDomainStep (domain choice), AddressStep (first address + test message)
                           + domain-choice / setup-logic / test-message helpers
    screens/
        _layout.tsx        package layout
        index.tsx          thread list (folder / label / search aware)
        [id].tsx           thread view + inline reply
        rules.tsx          automation rules
    settings/
        provider.tsx       domain list + verification (in-app Settings → Mail → Domains)
            + AddDomainForm, DnsRecordsPanel, DomainCoverageControl, RemoveDomain, CopyButton
        mailboxes.tsx      shared-inbox CRUD + member CRUD, people and groups (+ Mailbox* parts)
        MailboxAddressesPanel + AddAddressForm   address CRUD (mail_addresses)
        AccountEmail.tsx   account setting Settings → Account → Email (+ DefaultFromPicker, EmailNameForm)
        MailAppSetup.tsx   account setting Settings → Account → Mail apps (+ MailAppLink, MailAppRecordsPanel)
        Classification.tsx account setting Settings → Account → AI classification (mode, taxonomy, recent results)
            + RecentClassifications, ClassifierUnavailable
        ClassificationOrg.tsx  org setting Settings → Mail → AI classification (org taxonomy)
        NotificationBatching.tsx  notify mode under Settings → Notifications → New messages (batched / important only)
        MemberEmailPanel + GroupEmailPanel   contributions to core's member / group drawers
        GroupRemovalNotice contribution to core's group-member-removal slot (the remove / delete group confirm)
        *.ts               zod schemas (addressSchema, mailbox-schema) and logic helpers for these screens
                           (domains, coverage, verification, removal, records, member rows, email name),
                           plus the hooks useAddressRules, usePersonEmail, useProfileToken, useReorderDomains
    system-settings/
        provider.tsx       deployment-wide provider credentials (setup console) + providerSchema.ts
    components/
        ComposeWindow + ComposeFields + RichTextToolbar (core) + compose-toolbar-items + ComposeHeader + ComposeFAB
        InlineComposeForm + InlineReply
        FromIdentityPicker (mailboxes + addresses) + ComposeFromRow + RecipientField + RecipientSuggestionList
        AttachmentRibbon + AttachmentStrip + AttachmentThumbnail + DropOverlay
            (+ attachment-preview-source, attachment-strip-auto-open)
        EmailHeader + EmailBody + EmailRow + EmailListToolbar + EmailDetailToolbar + ToolbarIconButton
            (+ rewrite-cid-references, thread-list-item)
        SearchBar + AdvancedSearchDropdown (+ advancedSearchSchema)
        NotFoundState
        LabelBadge + AiLabelChip (AI classification label in the message header)
        MailboxSidebarSection + UnifiedInboxSection
        RichTextEditor (type re-export; the editor is core's shared Tiptap editor)
        ContactSuggestionsList (when Contacts is installed)
    hooks/
        useMailboxes + useMailboxFolderCounts + useAddressViews + filterMailboxes + splitMailboxes
        useSendableIdentities + groupSendableIdentities + defaultFromIdentity + useComposeFrom + composeFrom (From choice)
        useThreadListItems + useMailSelection + useMailListShortcuts + useThreadNavigation
            + mailListHelpers + useScrolledToBottom
        useComposeState + composeSchema + composeEvents + useAttachments + useComposeAttachments
            + useDraftMessage + useSaveDraft + closeWithDraft + useSendEmail + useMailSendReadiness
        useMailEditor (.web / .native) + useOpenReply + replyContext (file drop comes from core's useFileDrop)
        useMailSearch + useSearchState + useSearchThreadItems + useRecipientSuggestions
        useMailBulkActions + useThreadActions + useLabels + useThreadClassification
    stores/
        compose-store           zustand: open compose windows + their drafts
        sidebar-store           zustand: per-mailbox expand/collapse state
        thread-list-store       zustand: list selection, focus, scroll
        thread-expansion-store  zustand: which messages in a thread are expanded
        attachment-preview-store / attachment-strip-store
        advanced-search-store   zustand: advanced search panel
        domain-choice-store     zustand: setup wizard's domain choice
```

As with the server list, `ls tinycld/mail/**` is the source of truth.

## Command line

Mail contributes a `mail` command group to the `tinycld` binary — a Go CLI the server cross-compiles and hands out from **Settings → About**. The source lives in this repo at `cli/`, declared through a `cli` block in `manifest.ts` naming the Go module. The OAuth scopes the commands need (`mail:read`, `mail:send`) are not declared in the manifest — `server/oauth_scopes.go` defines them and `registerShared` in `server/register.go` registers them with `oauth.RegisterPackage`, and the scope catalog, the consent screen, and the CLI's login request are all derived from that.

| Group | Commands |
|-------|----------|
| Reading | `search`, `list`, `read`, `attachments`, `download` |
| Sending | `send`, `reply`, `draft`, `draft send` |
| Labels | `labels`, `label add`, `label remove` |
| Mailboxes | `mailboxes`, `status` |
| Thread state | `archive`, `trash`, `spam`, `star`, `unstar`, `move`, `mark` |

Folder, label, star, and read changes write the caller's own per-user thread state, so they never affect other members of a shared mailbox.

See [the command line tool](https://tinycld.org/docs/command-line-tool) for setup and authentication, the [full CLI reference](https://tinycld.org/docs/reference/cli-reference) for every flag, and the in-app help topic `help/command-line.md`.

## Measures

Made on 2027-01-01 on one machine (Mac16,7, 14 cores, 48 GiB) that did other work at the same time, so each row has the load average. State A: the planner statistics of a young database. State B: the server started again after the data load, so the statistics agree with the data. The data is filled by SQL (`tests/measure/fill.ts`).

| Measure | Data | Load | State | Result |
| --- | --- | --- | --- | --- |
| Open a list of messages (Chromium, press to first rows, CPU x1) | 67,250 messages, inbox of 20,000 | 8-20 | B | first rows 30-55 ms. Next page 23-51 ms. |
| Threads on page 1 of that list (bar: 20 or more), **FAILED** | the same, with a thread of 300 as the newest | 8-20 | B | 12 threads in a page of 100 states |
| The same, CPU x4 | the same | 23-145 | B | 90-220 ms |
| Mark read or archive, 1,000 messages | the same | 25-75 | A | commit 110-305 ms |
| The same | the same | 18-210 | B | commit 110-1,490 ms; median of each case below 1 s |
| Search, a word in 33,728 messages, 20 hits | the same | 9-17 | B | 77-85 ms, 69 KB |
| The answer of a search (bar: 2 MiB at most), **FAILED** | 20 hits with bodies of 1 MiB | 9-17 | B | 21.6 MB: each row has its whole text |
| 10 live unread counts while 20 mails arrive | the same | 11-16 | B | first answer 0-19 ms; last push 97-110 ms after the last mail; other writes 48 ms at most |
| Drafts, page of 25 | 201 drafts, 5 of 1 MiB | 11-15 | young | 8-14 ms |
| The answer of that page (bar: 2 MiB at most), **FAILED** | the same | 11-15 | young | 3.3 MB |
| One delete of a mailbox row, with no hook (before `mail.deleteMailbox`) | 49,000 messages | 27-50 | B | 18.4 s, and each other write waits that long |
| The same, with the hooks of core | 20,000 and 49,000 messages | 11-54 | B | refused (`server_error`), and nothing is deleted |

`mail.deleteMailbox` at the Ferrobase pin `3569d9f67`, on 49,000 messages with one address that took all of them (`tests/measure/fill.ts` gives the rows; the measure script is not in the repository). A probe sent one small write at a time, and a mail came in by SMTP each second. State B. The bar is a part below 0.5 s at the 95th percentile and the whole delete below 10 minutes.

| Part | Load | Call | To the end | One part, median / p95 / max | Other write, median / p95 / p99 / max | Mail, median / p95 / max |
| --- | --- | --- | --- | --- | --- | --- |
| 100 (used) | 36-124 | 6 ms | 295 s | 160 / 350 / 640 ms | 3 / 110 / 210 / 2,700 ms | 100 / 390 / 2,300 ms |
| 250, **FAILED** | 36-117 | 5 ms | 171 s | 210 / 1,300 / 1,900 ms | 2 / 140 / 700 / 1,500 ms | 130 / 900 / 1,400 ms |

A client that sends many writes and does not wait for the answers waits behind its own writes, up to 60 s in these runs. With a write each 5 ms the server refuses writes with `rate_limited`.

A delete of 1,000 messages adds 1,000 rows of the native audit log (one for each state).

The drafts list has no limit: a run proves 60 drafts of 1 MiB, and no more.

## Development

```sh
# The workspace root is assembled by @tinycld/bootstrap; add this package to it
cd ~/code/tinycld
npx @tinycld/bootstrap@latest --assemble-only --with mail   # or: git clone git@github.com:tinycld/mail.git

# Install at the WORKSPACE ROOT (never inside a member) — links members + runs the generator
pnpm install

# Run the full stack (Expo + PocketBase + IMAP + SMTP servers)
cd tinycld && pnpm run dev
```

By default `pnpm run dev` binds IMAP to `:1143` and SMTP to `:1587` (dev mode plain-text listeners), plus `:1993` / `:1465` implicit TLS when a certificate is configured. Set `IMAP_ENABLED=false` / `SMTP_ENABLED=false` to disable.

## Standalone checks

Run checks from inside this member via the `tinycld-pkg` CLI (`@tinycld/package-scripts`, linked by the workspace install). The canonical biome config is `tinycld/biome.json`; this repo ships no `biome.json` of its own.

```sh
cd ~/code/tinycld/mail
pnpm exec tinycld-pkg check       # biome + tsc + vitest, scoped to this member
pnpm exec tinycld-pkg test        # vitest only
pnpm exec tinycld-pkg typecheck   # tsc only
pnpm exec tinycld-pkg test:e2e    # playwright (this package only)
cd server && go test ./...        # Go server tests
```

## CI

`.github/workflows/ci.yml` runs two jobs on every push to `main` and every PR: **Typecheck & Unit** (`pnpm exec tinycld-pkg check` — biome lint, tsc, vitest — followed by `go mod download`, `go build ./...` and `go test -count=1 ./...` in `server/`, then `go build ./... && go test ./...` in `cli/`; `tinycld-pkg` runs no Go tests, so these steps run them) and **E2E** (`pnpm exec tinycld-pkg test:e2e` via Playwright, uploading trace / screenshot artifacts on failure). Each job assembles a workspace with `tinycld/tinycld` as a sibling (a branch matching the PR's when one exists, else `main`), runs `pnpm install` at the workspace root, and runs the checks — exactly what a developer does locally.

## Package anatomy

- `manifest.ts` — declares the package's client-side capabilities (routes, nav, sidebar, `slots`, `setupSteps`, settings + account-settings + system-settings panels, collections, migrations, server module, `ports`, help, seed, `search` adapter, `automation` definitions, `payloads` contract, `cli` module, `sidebarContributions` to core's slots, `notifications` events, `notificationTypes` (the server notification types and their switches in Settings → Notifications), `recordLabels`, `repository`, and the `peerVersions` core pin). Server-side registrations such as quota sources (`server/register.go`) and OAuth scopes (`server/oauth_scopes.go`) live in Go.
- `package.json` — name and exports map; framework deps come from the workspace root, and the `@tinycld/core` pin lives in `manifest.ts` as `peerVersions`
- `tsconfig.json` — typecheck config (lint config lives in the app shell's `biome.json`)
- `pb-migrations/` — PocketBase migrations (symlinked into the app shell's server on `packages:generate`)
- `server/` — Go server module, registered by the generator
- `server/automation.go` — Go trigger filters and owner resolvers for the workflow-rules engine
- `server/automation_actions.go` — Go action handlers for the workflow-rules engine
- `cli/` — Go module contributing this package's `tinycld` command group
- `help/` — in-app help topics (markdown + frontmatter)
- `tests/` — vitest unit tests (`pnpm exec tinycld-pkg test`) and playwright e2e specs
- `vitest.config.ts`, `playwright.config.ts` — test configs that extend core's (`@tinycld/core/vitest-config`, `@tinycld/core/playwright-config`)
- `docs/` — design notes (`folder-counts-realtime.md`, `superpowers/` plans and specs)
- `tinycld/mail/` — TypeScript source, including `automation.ts` (workflow-rules trigger and action definitions)

### Contributable slots

Mail exposes two slots for other packages to extend (`slots` in `manifest.ts`):

- `sidebar.after-labels` — rendered below the Labels group, above the Rules and Help links.
- `setup-domain-options` — extra options on the setup wizard's email-domain step (`setup/EmailDomainStep.tsx`).

Other packages can target these slots via `sidebarContributions` in their manifest. See [Sidebar slots](https://tinycld.org/docs/anatomy/sidebar-slots) for the full contract.
