# mail

Email with shared mailboxes. A feature package of [tinycld](https://tinycld.org/), which runs on Ferrobase.

The mail store is `mailproto`, a Rust package of the server binary and a peer of this package (`manifest.ts`). It receives mail on port 25, keeps domains, mailboxes, addresses and messages, and has the search index. It stays inactive until `pkg.mailproto.hostname` and `pkg.mailproto.outbound` have a value.

## What the package does

- Lists of conversations for each folder of each mailbox, and one list for all inboxes. A conversation shows its messages, pictures and files.
- Actions on conversations: archive, spam, trash, move to inbox, read, unread and star, with undo. Delete forever from Trash and Spam.
- Search with filters.
- Shared mailboxes: members (people and groups), roles, addresses, closed addresses, delete of a mailbox.
- The own addresses of a person: the default one and the display names.
- Rules of core, a notification of new mail, the storage count and the audit log.

The app does not write or send mail. A draft opens as text.

## Data

The collections of this package (`schema.ts`, `migrations/`):

| Collection | Holds |
|---|---|
| `mail/arrivals` | One small row for each delivered copy, with no text of the message. Rules and notifications start from it |
| `mail/notices` | The messages of an open notification window, and who got each notification |
| `mail/settings` | The choice of one person: notifications of known senders only |
| `mail/heirs` | Who got the mail of a removed person, for the storage count |

Of `mailproto`, the package uses `domains`, `domain_groups`, `mailboxes`, `members`, `addresses`, `profiles`, `identities`, `folders`, `threads`, `thread_states`, `messages`, `states` and `deliveries`. A folder and the marks of a message are shared by the members of its mailbox.

## Server code

`server/index.ts` loads the modules.

| Files in `server/` | Do |
|---|---|
| `arrivals.ts`, `arrival.ts` | The `mailproto.delivered` entry, the job that writes the arrival, and the deletes of old and left-over rows |
| `filters.ts`, `automatic.ts` | The `mailproto.filters` entry that marks automatic mail |
| `automation*.ts` | The trigger and the actions of the rules, their owners, fields and audit entries |
| `notify*.ts`, `notice-messages.ts` | The notification of new mail, and its removal from people who lose the mailbox |
| `push-off.ts` | Keeps the push of `mailproto` off |
| `guards.ts` | The access level of a person on writes of `mailproto` |
| `audit.ts`, `audit-names.ts` | The entries of the audit log |
| `delete-mailbox.ts`, `delete-mark.ts` | The delete of a shared mailbox |
| `offboard.ts`, `heirs.ts` | The mail of a removed person |
| `storage.ts` | The bytes of mail for the storage limit |
| `image-proxy.ts`, `image-url.ts` | The remote pictures of a message |

`mail-fill.ts` is for server tests only, and `mailproto-types.ts` is for `tsc` only.

## Client code

`routes/` has the list, the conversation and the draft pages. `settings/` has the screens **My email**, **Shared mailboxes**, **Closed addresses** and **New mail notices**. `client/` has the modules of the slots of core (the shortcut letter and the notification types). `components/`, `hooks/`, `lib/` and `stores/` hold the rest. `shared/` is the code for both sides. Server code must not import client code. `help/` has the in-app help.

## Rule of the server code

**No hook of this package runs in the transaction of a delivery.** A hook there that fails makes the server refuse the mail with `451`. That transaction writes these collections of `mailproto`: `mailboxes`, `folders`, `threads`, `messages`, `states` and `thread_states`. It also writes rows of `files` of core. Add no `beforeCommit` hook on one of them, and thus no `auditCollection`, and no `before` hook of a create or an update. A `before` hook of a delete is permitted, because a delivery deletes no row: `mailproto/messages` has two. Work after a delivery starts from `mailproto.delivered`, and runs in a job. `server/delivery-hooks.test.ts` proves the rule.

So the audit log has no entry for the create or rename of a mailbox (G217). Ferrobase has a native audit of domains, mailboxes, members and addresses, but the screen "Audit log" of core reads only `core/audit_logs`, so an admin does not see those rows. This package makes the entries for all but mailboxes, and one entry for the delete of a mailbox (`server/audit.ts`). They stay until a screen shows the native rows. A remove of an address has the verb `removed`; a move of an open address to another mailbox has `moved`; an address that was closed and is open after has `reopened`, also when it moves in the same write; a move of an address that stays closed has `updated`. Each has the names of the mailboxes, and there is no second entry with their ids. At a removal of a person `server/offboard.ts` writes these entries: `removed` with no new owner; with a new owner `moved` for an open address that moves, and `updated` for a closed one that moves. At the delete of a domain, the entry of an address shows only the part before the `@` (`server/audit-names.ts`). The screen **Closed addresses** (`settings/closed-addresses.tsx`) is for an admin or owner, and the rules of `mailproto` decide each write (`server/closed-addresses.test.ts`).

The delete of a mailbox takes no more than 500 member rows, because the hooks of one commit share 100 ms (measured: 500 rows pass with 136 ms clock and 63 ms CPU; 1,000 fail). This limit goes with the hook.

## Access level of a person

An owner or an admin sets the level of a person in Mail ("Package access" in `CONVERSION.md` of the app).

- The read rule of `mail/arrivals`, the picture route and the notification refuse the level `none`.
- `server/guards.ts` refuses each write of a client in `mailproto` for the levels `readonly` and `none`. A function that writes with full authority for a person, such as `mail.deleteMailbox`, calls `requirePackageWrite` first. A delivery, the reconciler, the hand-over at the removal of a person and the delete job write with full authority, and no guard runs (`server/delivery-hooks.test.ts`).
- G220: the read rules of `mailproto` are its own. A person with the level `none` still reads the mail of their mailboxes by sync and by HTTP. To take it away, remove the person from the mailbox.
- G229: the two routes of `mailproto` that delete mail for good run no guard. A member with the level `readonly` or `none` can delete with a client other than the app; the screens do not offer it (`server/delete-forever.test.ts`).
- Cost of the guard on a busy development machine, median of 7 client writes, with and without it: 200 messages marked as read 114 and 31 ms, 1,000 marked as read 650 and 160 ms, 200 member rows deleted 200 and 66 ms.
- One write of a person with more than about 4,000 records fails with the guard (`hook_timeout` at 8,000). No screen sends so many.

| Gap | What is missing | What this package does until then |
|---|---|---|
| G208, G229 | No setting stops the built-in push of new mail of `mailproto`, and the push does not ask the level of a person in Mail | `server/push-off.ts` keeps `profiles.notify` at `off`, and the notification of new mail of this package is the only one (`server/notify.ts`). A seeded profile has `all` until its next write (the seed runs no hook) |
| G200 | A search reads a last term of one letter as a whole word | `cutLastLetter` of `shared/search-form.ts` does not send it, and `hasWordStarting` reads it over the hits. Both go, with `letter` of a part, at a pin that has the fix |
| G243 | `DELETE /api/mailproto/messages/{id}` deletes a message in any folder | `deleteMessages` of `lib/delete-forever.ts` reads the folder of each message from the server again, directly before the deletes of each part of 20, and skips one that moved. A move between that read and the delete still loses the message |
| G233 | A live list above 10,000 rows cannot recover by itself: a change of view can read the whole view, which the server refuses (`too_many_rows`) | Nothing. The screen shows "Your mail did not load", and **Try again** or a reload of the page gets the list |
| G251 | The routes of a message part and of a raw message of `mailproto` know no byte `Range` | A file of a message over 8 MB cannot be shown or saved on an Android device: core refuses it, and the person opens it on the web (`hooks/use-message-files.ts`) |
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

## Automation rules

`server/automation.ts` gives the rules of core one trigger and three actions. The help topic is `help/rules.md`.

- **Trigger `mail:message-received`**, "A message arrives": a create in `mail/arrivals`. Fields: subject, sender, sender name, attachments, receiving address. Extra field: "Sender is in my contacts", from the address lookup of core, for a rule of a person. With no answer there is no field, so a condition on it matches neither way. No rule starts for the verdicts `junk` and `virus`.
- **Actions** `move-to-folder` (archive, trash, spam, inbox), `mark-as-read`, `star-message`. Each one writes the `mailproto/states` row of the message with the rights of the author of the rule at run time. The state is shared by all members of the mailbox. An action writes nothing when the state is as it wants it. No action sends or forwards mail from a mailbox (G202).
- **Owners:** each member of the mailbox, direct or through a group. A rule of the organization runs one time for each arrival, and changes only mail that its author can change.
- **No loop:** `core:send-email` is refused for an arrival with `is_automatic`. No trigger is on a state of a message.
- **Order:** the actions of the rules of one arrival run one after the other: the rules of the organization by position, then the rules of each person. One slow action delays the rules after it.
- **Audit:** each change of a state by a rule has two rows, but not in the own personal mailbox of the author of the rule. The entry of this package in the audit log of core (`server/automation-audit.ts`) names the author of the rule as the person, with `via` `rule` and `metadata.rule`. The native row of `mailproto` has `actor_kind` `job` and no person (G241).
- **Audit, own personal mailbox:** a rule of its owner gets no entry in the log of core. A rule of another member of that mailbox, or of the organization, gets one, with the name of the owner.
- **An entry that cannot be written** gets no new try: the mail stays changed, and the history of the rule shows the action as failed, which counts toward the 20 failures that turn a rule off.
- **Lost entries:** the mail is changed and has no entry when the server stops after the change and the author then loses the right or the rule is turned off, or after four stops, or when the 8 s of the action end between the two writes, or when the entry fails.
- **History of a rule:** core keeps the values of the fields of the trigger in `core/rule_runs` (newest 200 of each rule), also after the delete of the message. The jobs of core hold these values while they wait. The history of a rule of the organization shows them to owners and admins.

## Search

The mail screen makes a live search of `mailproto/messages`: subject, sender, the To line, body and attachment text (not Cc, which the index does not have); whole words, and the start of the last one. The read rules of `mailproto` filter the hits (`server/search-rights.test.ts`; see G220 above). `shared/search-form.ts` makes the plan.

- Filters: From, To, Subject, Body (at most 2 of these and the search box), date, mailbox and attachment on the server; the folder on the device.
- Filters with no word use no search: a live query reads them (`hooks/use-filter-hits.ts`), driven by the state rows for a folder or the starred mail, else by the messages. There the server reads the folder, and only a folder with the attachment filter reads a window. Such a list reads one window, but G233 applies to it.
- A page has 10 hits and a search at most 50, because each hit comes with the texts of its message (G122, G156). A join of two fields and a folder filter read only these.
- The search is in the address of the list page. Core takes the values of an address out of error reports, and at a sign-out it keeps only the path. In a browser, **Back** can still show an older address: `by` says whose search it is, and another person does not get it.
- No search palette (G59) and no filter by label (G207).

## Image proxy

A remote picture of a message comes through the server (`server/image-proxy.ts`), so the sender does not see the reader.

- The function `mail.imageToken` gives a token for one user and one message, valid for 10 minutes. It keeps the hashes of the first 900 remote image URLs of the HTML. The route `/api/mail/image` answers only for one of these URLs, and checks at each picture that the user can read the message.
- The far server must be at a public address (`fetch` refuses others, also at a redirect), on port 80, 443 or `imageProxyExtraPort`. At most 3 redirects, 8 s and 10 MB. Only raster image types pass, by their first bytes, so no SVG.
- At most 6 pictures of one user and 12 of all users load at one time; more get `429`. A URL that gave no picture is not asked again for 30 s for that user.
- `mail.imageToken` has no rate limit: only a person who reads the mailbox can call it in a loop.

## New-mail notification

`server/notify.ts`. The job that writes the arrival of a message opens a window of 2 minutes for its mailbox, so nothing runs in the transaction of a delivery. The window is a delayed job: it stays over a stop of the server (`server/notify-restart.test.ts`). At its end, each member of the mailbox, direct or through a group, gets one notification of the type `mail_new_message`: one mail gives its sender and subject and a link to the message, more mails give their number, the name of the mailbox and a link to its inbox, with no sender. A message gives none when it then is not in the inbox, is read, is marked as deleted, is junk or a virus, or is gone, and a person gets none of a mail from one of their own addresses. A message that arrives more than 6 hours after its `received_at` is an import, and gives none. So after a stop of the server of more than 6 hours, mail of that time gives none. More than 500 mails in one window give two notifications.

Core asks at the time of the delivery if the person can read the message, refuses a disabled person and the level `none`, and has the switch of the type (**Settings → Notifications**). **Settings → New mail notices** has one choice more, known senders only (`mail/settings`). It asks the address books of core; with none, each sender is known. Those people get their notification from jobs of 10 people each.

Measured on a busy development machine, 100 members and 200 mails of 200 senders in one window, with no address book: the window job 16 ms, and with known senders only for all members 10 jobs of 0.6 to 1.0 s each (one job did it all in 7.8 s, and a run has 10 s). With the address book of `contacts`, 10 members and 200 senders in one window (2,000 lookups, none known): all jobs of the window 0.5 s.

`mail/notices` holds the messages of an open window, and then one row for each record of a notification, with its users: the message of a notification of one mail, and the mailbox for many mails. A person who loses the mailbox loses its notifications, and so does everyone when the mailbox is deleted. A person who becomes a guest, or gets the level `none`, keeps the notifications that they have. When one message is deleted for good and its mailbox stays, a `before` hook of the delete enqueues a job of that mailbox that takes its notification, and one that takes its arrival row. They are no `after` hooks: those store one run for each deleted message, and the runs of a large mailbox hold each later `after` hook back. The delete of a mailbox enqueues neither. A daily job also takes the notifications from a person who is no longer a member, in case the job of the removal (10 attempts) failed for good. A row of `mail/notices` lives as long as its notification, and core keeps a notification with no age limit.

A job of this package has ids only. The job of core that delivers a notification of one mail (`mail.notify.deliver`) has its sender and subject. When it fails for good, the server keeps them for the time of `--failed-job-retention-days` (7 days by default), also after the message is deleted. No function or route gives out the payload of a job; the operator of the server can read it.

A locked phone can show the title and the body, so the sender and the subject, as the phone is set up.

## Measures

Made on 2027-01-01 on one machine (Mac16,7, 14 cores, 48 GiB) that did other work at the same time, so each row has the load average. State A: the planner statistics of a young database. State B: the server started again after the data load, so the statistics agree with the data. The data is filled by SQL (the fill script is not in the repository).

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

`mail.deleteMailbox` at the Ferrobase pin `3569d9f67`, on 49,000 messages with one address that took all of them (the fill and measure scripts are not in the repository). A probe sent one small write at a time, and a mail came in by SMTP each second. State B. The bar is a part below 0.5 s at the 95th percentile and the whole delete below 10 minutes.

| Part | Load | Call | To the end | One part, median / p95 / max | Other write, median / p95 / p99 / max | Mail, median / p95 / max |
| --- | --- | --- | --- | --- | --- | --- |
| 100 (used) | 36-124 | 6 ms | 295 s | 160 / 350 / 640 ms | 3 / 110 / 210 / 2,700 ms | 100 / 390 / 2,300 ms |
| 250, **FAILED** | 36-117 | 5 ms | 171 s | 210 / 1,300 / 1,900 ms | 2 / 140 / 700 / 1,500 ms | 130 / 900 / 1,400 ms |

A client that sends many writes and does not wait for the answers waits behind its own writes, up to 60 s in these runs. With a write each 5 ms the server refuses writes with `rate_limited`.

A delete of 1,000 messages adds 1,000 rows of the native audit log (one for each state).

The drafts list has no limit: a run proves 60 drafts of 1 MiB, and no more.

## Development

The package is a git clone in `packages/mail/` of the app ([tinycld/tinycld](https://github.com/tinycld/tinycld), branch `v1`). See `docs/v1/workspace.md` of the app. From the root of the app:

```sh
cp pnpm-lock.core.yaml pnpm-lock.yaml && pnpm install --no-frozen-lockfile
node scripts/get-ferrobase.mjs      # the Ferrobase of the pin, in ../ferrobase
pnpm run dev
pnpm run check --package mail
pnpm run e2e packages/mail/
```

`tests/mail-server.ts` has the settings of a test server that receives mail on 127.0.0.1.

## CI

`.github/workflows/ci.yml` runs on each pull request and on each push to `v1`. It takes core from the branch of the same name, else from the base branch or `v1`, and builds the Ferrobase of its pin. The required check `check` runs `pnpm run check --package mail`, an audit of the npm packages that ship, and the native bundles for iOS and Android. The required check `e2e-result` runs the specs of the package in two shards.
