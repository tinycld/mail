---
title: Mail notifications
summary: The app sends no notification of new mail today, and what the account suspension notice means
tags: [notifications, push, new mail, suspended]
order: 85
---

## New mail

Today the app sends no notification of new mail: no push, and nothing in the notification list. Open **Mail** to see new messages.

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
