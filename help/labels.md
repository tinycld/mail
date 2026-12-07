---
title: Labels
summary: Colored tags for organizing threads
tags: [labels, tags, color, organize]
order: 60
---

## What labels are

Labels are colored, named tags you can attach to threads. Unlike folders (where a thread is in exactly one), a thread can have any number of labels, and a label can be on any number of threads.

A label is either **yours** or **shared**. Only you can see your own labels. A shared label is for the whole organization: every member can see it and apply it, but only an owner or admin can rename or delete it.

Labels you apply are **per user** — what you label as "Urgent" doesn't appear that way for other members of a shared inbox. They use the same label system as [Contacts](help://contacts:labels), so a label called "Clients" works consistently across packages.

## Managing labels

Click the gear icon next to **Labels** in the sidebar. The label manager dialog opens:

- The list of your labels and the shared labels, with name and color swatch.
- **Add label** — name + color picker. A label you add is your own.
- Click a row to rename it or change its color. The trash icon deletes it.
- A shared label shows **Shared** and has no edit or delete, unless you are an owner or admin.

Deleting a label removes it from every thread (and every contact, etc.) that had it assigned — but doesn't delete the threads themselves.

## Making a shared label

Only an owner or admin can make a shared label. The label manager always makes a label of your own, also for an owner or admin. To make a shared label, an owner or admin does one of these:

- In a mail app connected over IMAP, create a folder under **Labels**, for example **Labels/Clients**. See [Connecting an IMAP client](help://mail:imap).
- Add a label to the organization's AI classification labels in **Settings → Mail → AI classification**. See [AI classification](help://mail:ai-classification).

## Assigning labels to a thread

Open the thread and click the **Labels** icon in the toolbar (on a narrow window it may sit under **More**). A picker appears — check labels to add, uncheck to remove. Changes commit immediately.

In the list view, labels appear as small colored chips next to the subject.

## Filtering by label

Each label is a clickable row under **Labels** in the sidebar. Clicking shows only threads with that label, across every inbox you have access to. You can select **multiple** labels at once (⌘-click) — the result is the union (threads matching *any* selected label).

## Cross-package

If you have Contacts installed and create a "VIP" label, it shows up in both contact and mail label pickers. Applying it to a contact and a thread groups them under the same label, but doesn't create a link between the records — each just has its own `label_assignments` row.

## See also

- [Folders](help://mail:folders)
- [Search](help://mail:search)
- [Contacts labels](help://contacts:labels)
