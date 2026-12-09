---
title: Mail notifications
summary: Turn new-mail notifications on or off, choose which messages notify you, and what the account suspension notice means
tags: [notifications, push, new mail, important, suspended]
order: 85
---

## Turn new-mail notifications on or off

1. Open **Settings → Notifications**.
2. Under **Mail**, find **New messages**.
3. Turn the switch on or off.

When the switch is off, you get no notification for new mail: no push, and nothing in the notification list.

## Choose which messages notify you

When **New messages** is on, two choices show under it:

- **All messages (batched)** — every new message in your Inbox notifies you. The server collects new mail for two minutes and sends one notification. One message shows its sender and subject. Two or more show "You have N new messages".
- **Important only** — only mail from a sender in your contacts sends a push. Other new mail still goes into the notification list, with no push.

In both modes, a message that a rule, AI classification or you move out of the Inbox before the notification goes does not notify you. Mail you send does not notify you.

## The account suspension notice (administrators)

Owners and admins can get the notice **An account has been suspended**. The server sends it when most of the recent hard bounces and spam complaints of the deployment came from one account. That usually means that somebody else has the account's password. The server suspends the account, so that the rest of the organization can still send mail. The account can no longer sign in, but a session that is already open stays valid until it expires.

To restore the account:

1. Look at the account's recent sent mail.
2. Reset its password.
3. Enable the account again. The app has no control for this step yet: an owner or admin sends `POST /api/account/enable` with the account's user ID (`{"user_id": "<id>"}`). If you cannot send an API request, ask the person who runs your server to do it.

The notice opens **Settings → Members**, where you can find the account.

To stop these notices, turn off **An account suspended after delivery failures (administrators)** in **Settings → Notifications**. Members see this switch too, but the server sends the notice only to owners and admins.

## See also

- [Delivery tracking](help://mail:delivery-tracking)
- [Mail rules](help://mail:rules)
- [AI classification](help://mail:ai-classification)
