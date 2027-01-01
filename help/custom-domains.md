---
title: Custom domains
summary: Adding your own domain so you can send and receive as you@yourdomain.com
tags: [domain, dns, mx, spf, dkim, postmark]
order: 110
---

## Why custom domains

Out of the box, Mail can send through whatever address your provider gives you. To actually use your own domain — `you@yourcompany.com` — DNS needs to be set up correctly: MX records to receive, SPF / DKIM to send, return-path for bounces, and your mail provider needs to know about the domain. Mail walks you through all of this.

## Adding a domain

1. **Settings → Mail → Domains**.
2. Scroll to **Domains** and click **+ Add domain**.
3. Enter the bare domain (e.g. `example.com`, not `@example.com` or `https://example.com`).
4. Click **Add**.

Mail enrolls the domain with your mail provider immediately. Mail creates the row only after that succeeds. So a domain that shows up here is one your provider already knows about. The row shows a checklist of verification steps. The row also shows the DNS records to publish right away. There is no extra step to reveal them.

## During first-run setup

When an owner or admin sets up the server, the setup wizard has an **Email domain** step. The step asks where your team's email addresses live. Other apps can add ready-made domain choices here as tabs, and each tab has its own setup. If there are no other choices, the step shows the form for your own domain immediately.

To use your own domain, select the **Your own domain** tab, enter the domain, publish the DNS records that the step shows, then click **Verify**. The domain shows as verified only when every check passes, for sending (SPF, DKIM, Return-Path) as well as receiving. Then the **Your address** step lets you make your first address on it. You can add more domains later in **Settings → Mail → Domains**.

### Your first address

The **Your address** step makes your first email address on a verified domain. To make sure that the address can send, click **Send a test message**. The message goes to your account email. The status below the button changes while the message travels:

- **Sent. Waiting for delivery…** — The mail provider accepted the message. The message did not arrive yet.
- **Delivered** — The mail server of the recipient accepted the message. The step is now complete.
- **Bounced** — The message did not arrive. The status shows the bounce type (soft, hard, or complaint) and the reason from the mail server.

If the message bounces, click **Check your DNS records**. This link opens the **Email domain** step again. Make sure that all DNS records are green, then send a new test message. For more about each status, see [Delivery tracking](help://mail:delivery-tracking).

The step shows the status of your newest test message. If you leave the step and come back, the step shows the same status.

## The verification checklist

Each domain has four checks, all four green is required for full send + receive. The exact targets depend on which [provider](help://mail:provider-setup) this server uses:

- **Inbound MX** — DNS MX records pointing at your provider's inbound host. The **Inbound MX** row on this page shows the exact host to use.
  - On a server with a custom `mail.inbound_mx_host` setting, that host applies to every domain.
  - **Postmark** (no custom setting): `inbound.postmarkapp.com`.
  - **Self-hosted SMTP, "Built-in listener" inbound mode** (no custom setting): `{{server-host}}`.
  - **Self-hosted SMTP, "Poll IMAP" inbound mode**: not checked — mail arrives via IMAP polling instead of MX.
- **Provider** — for Postmark, the Postmark API confirms your domain's inbound forwarding is configured. For self-hosted SMTP, this confirms the public hostname is set. Either way the provider itself is set up once for the whole deployment, not per domain.
- **SPF** — DNS TXT record authorizing the sending host. Required so recipient servers don't mark your mail as spam.
- **DKIM** — DNS CNAME / TXT records for cryptographic signing of outgoing mail. Required for deliverability. Postmark generates the keys; self-hosted SMTP expects a record at `<selector>._domainkey.<domain>` where the selector comes from your provider settings (defaults to `tinycld`).
- **Return-Path** — DNS CNAME for bounce handling. Postmark provides the target; for self-hosted SMTP we use the presence of a DMARC record at `_dmarc.<domain>` as the indicator.

The DKIM and Return-Path records appear as a **DNS records to publish** list under the checklist. Each record shows its host, type, and value, ready to copy. Most DNS providers (Cloudflare, AWS Route 53, GoDaddy) let you paste these directly. This list shows only while the domain is not yet fully verified. Once every check is green, the checklist alone is enough.

## DNS records for mail apps

A verified domain shows **DNS records for mail apps (optional)**. With these records, Apple Mail, Outlook, Thunderbird and other apps find the server settings when a person types an address on the domain. They do not change verification. All of them point at `{{server-host}}`.

| Record | For |
|---|---|
| `_imaps._tcp` SRV → `{{server-host}}` port 993 | mail apps that read SRV records |
| `_submissions._tcp` SRV → `{{server-host}}` port 465 | mail apps that read SRV records |
| `_autodiscover._tcp` SRV → `{{server-host}}` port 443 | Outlook |
| `autoconfig` CNAME → `{{server-host}}` | Thunderbird |
| `mail` CNAME → `{{server-host}}` | Apple Mail, which tries `mail.<your domain>` |

The two CNAME records work only when this server has a TLS certificate for `autoconfig.<your domain>` and `mail.<your domain>`. Without one, leave them out; the SRV records work with the certificate the server already has.

People can also get their settings from **Settings → Account → Mail apps**. See [IMAP](help://mail:imap).

## Verifying

After publishing the DNS records, click **Verify** in the domain row. Mail re-runs every check. DNS propagation can take a few minutes (occasionally hours), so it's OK to come back later.

Mail also re-verifies any not-yet-fully-verified domain automatically once per hour in the background. So if your DNS records are correct but propagating slowly, the domain will eventually flip to green on its own.

## Who gets an address on a domain

Each domain has a setting **Who gets an address here?**:

- **Everyone** — each person gets their email name on this domain. For example, if Nathan's email name is `nathan`, Nathan gets `nathan@` on this domain. People who join later also get it.
- **Members of these groups** — only members of the groups that you choose get their email name on this domain. When a person joins one of the groups, the person gets the address. When the person leaves all of the groups, the address stops receiving mail.
- **Only people I add** — nobody gets an address automatically. To add an address for a person, open **Settings → Members**, click the person, and use the **Email** section. To add an address for a shared inbox, use **Settings → Mail → Shared inboxes**.

To make groups, go to **Settings → Groups**. When you remove a person from a group, the confirm message shows the addresses that the person loses.

If you delete the last group of a domain, nobody gets an address on that domain. The domain shows a warning until you choose a group.

On a domain set to **Everyone** or **Members of these groups**, a person's email name is reserved for that person, so a shared inbox cannot use it there.

The first domain you add is set to **Everyone**. Each domain you add after that starts as **Only people I add**, so adding a domain never gives out addresses until you choose to.

Before TinyCld applies a change, it shows which addresses the change adds and which addresses stop receiving mail. To apply the change, click **Apply**.

The setting, not the verification, decides which addresses exist. If a domain loses verification, its addresses stay. The domain cannot send mail until it is verified again. The **From** list marks such addresses **domain not verified**.

## The order of domains

Drag the domains to set their order. The first verified domain in the order is the **main domain**: a new person's inbox is created there, and people send from it unless they choose another address.

## What "fully verified" enables

- **Send** — outbound from any address on this domain works.
- **Receive** — inbound mail to an [address](help://mail:addresses) on this domain appears in the inbox that has the address.
- **Bounce tracking** — delivery callbacks update each sent message's status. A delivered message shows "Delivered" and keeps `delivery_status` "sent". A failed message gets `delivery_status` "bounced" or "spam_complaint". See [Delivery tracking](help://mail:delivery-tracking).

## Inbound routing

When a message arrives at `someone@yourdomain.com`, what happens next depends on which provider this server uses.

**Postmark**:

1. Postmark receives the message (because of your MX records).
2. Postmark POSTs the parsed JSON to your TinyCld instance at `/api/mail/inbound/{webhook_secret}`.
3. TinyCld looks up the recipient against the addresses of each inbox (`mail_addresses`), scoped to this domain.
4. If a match is found, the message is delivered to the Inbox folder of that inbox and replicated to every member.
5. If no match is found, TinyCld returns a 403 and Postmark generates a bounce back to the sender.

The webhook secret is a per-domain random 32-character hex string, auto-generated when the domain is created. URLs containing this secret are visible to owners and admins at **Settings → Mail → Domains → Webhook URLs** (Postmark only — self-hosted SMTP doesn't use webhooks).

**Self-hosted SMTP (built-in listener)**:

1. TinyCld's port 25 listener accepts the connection from the sending MTA.
2. RCPT TO is resolved against the same address table. Unknown recipients are rejected with `550 5.1.1 No such mailbox` so the sending MTA bounces.
3. The DATA payload is parsed and dispatched to every matching inbox via the same code path Postmark webhooks use.

**Self-hosted SMTP (IMAP fetcher)**:

1. The fetcher logs in to your configured IMAP server every poll interval.
2. Unseen messages are pulled and parsed.
3. Each recipient on the message is resolved against the address table, **scoped to the domains added here** (so a fetcher polling an IMAP account that receives mail for many domains only routes mail for domains this server owns).
4. Successfully ingested messages are marked `\Seen` so the next poll skips them.

## Removing a domain

To remove a domain, click the trash icon on its row in **Settings → Mail → Domains**, then click **Remove domain**.

Removing a domain also does these things:

- It releases the domain at your email provider.
- If the service manages DNS for the domain, it removes the domain's DNS records.
- It deletes every address on the domain.
- It deletes every inbox whose main address is on the domain, and all their mail.

You cannot undo this. Make sure that no one uses the addresses before you remove the domain. If you manage the DNS records yourself, remove them at your DNS provider.

## See also

- [Provider setup](help://mail:provider-setup)
- [Your email addresses](help://mail:addresses)
- [Shared inboxes](help://mail:mailboxes)
- [Delivery tracking](help://mail:delivery-tracking)
