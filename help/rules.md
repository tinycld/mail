---
title: Mail rules
summary: File, mark and star mail automatically when it arrives
tags: [rules, automation, filters, workflow]
order: 100
---

## To make a rule for your mail

1. Open **Settings**, then **Rules**. Press **New rule**.
2. At **Trigger**, choose **A message arrives**.
3. Add conditions. With no condition, the rule runs for each mail.
4. Add an action, then save.

See [Automation rules](help://core:rules) for how the builder works.

## What you can check

- **Subject**
- **Sender** (the email address) and **Sender name**
- **Has attachments**
- **Received at address**: the address that got the mail. For mail to the address of a group, it is that address, in the mailbox of each person of the group. It is empty for mail to a catch-all address.
- **Sender is in my contacts**: only in your own rules. It needs an address book, such as the contacts package. If the server cannot know the answer, the condition matches neither way. **Test against recent items** cannot know it.

## What a rule can do

| Action | What it does |
|---|---|
| **Move to folder** | Moves the mail to **archive**, **trash**, **spam** or **inbox** |
| **Mark as read** | Marks the mail as read |
| **Star the message** | Stars the mail |

You can also use the actions of core, such as **Send me a notification** or **Send an email**. **Send an email** sends from the address of the server, not from your mailbox. A rule cannot send or forward mail from your mailbox.

## Recipes

**File newsletters.** If **Sender** contains `newsletter@`, use **Move to folder** with **archive**, then **Mark as read**.

**Get a message about invoices.** If **Subject** contains `invoice`, use **Send me a notification**.

## Shared mailboxes

A mail has one folder, one read mark and one star for all members of a mailbox. **Your own rule on a shared mailbox changes the mail for all members.**

- Your rule runs for the mail of each mailbox that you are a member of, also through a group.
- A reader cannot change mail. The history of the rule then says **Skipped**, with the reason.
- The audit log of the organization gets an entry for each change that a rule makes, with the author of the rule. Your own rule on your own mailbox gives no entry.
- If two rules move one mail, the last one decides. Your rules run in their order. Rules of the organization run first, then the rules of each person, always in the same order of people.

## Rules of the organization

An owner or an admin can make a rule for the organization. It runs one time for each mail that arrives, in each mailbox.

- It changes only mail that its author may change. For example, Ann is an admin, and a member of the mailbox **Support** but not of the mailbox **Sales**. Ann's rule moves mail with `invoice` in the subject to **archive**. It moves such mail in **Support**. For such mail in **Sales** nothing moves, and the history says **Skipped**.
- **Privacy:** a rule of the organization on mail shows its author, each owner and each admin of the organization the subject, the sender, the sender name, the receiving address and if there are attachments, of mail in all mailboxes, in the run history and in a webhook or email of the rule. This includes mailboxes that they are not a member of. Members who are not admins do not see this history.

## Junk mail

No rule runs for a mail that the server put into **Spam**, or that has a virus.

## Automatic mail

A rule sends no email because of automatic mail, such as an automatic reply, a mailing list, or mail that a rule of this server sent. This stops two servers that answer each other. The history says **Skipped**. Rules that move, mark or star still run.

## What the history keeps

The history of a rule keeps, for each mail that the rule checked, also when the conditions did not match: the subject, the sender, the sender name, the receiving address and if there are attachments. It does not keep the text of the mail. It stays after you delete the mail, and after you leave the mailbox. It goes when you delete the rule. The server keeps the newest 200 runs of each rule.
