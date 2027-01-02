---
title: Shared mailboxes
summary: Mailboxes that a team uses together, their members, roles and addresses, and your own address
tags: [shared mailbox, shared inbox, mailbox, shared, address, members, owner]
order: 20
---

A shared mailbox is for an address that a team uses together, for example `support@`, `sales@` or `team@`.

If your access to Mail is read-only, you can see these lists and change nothing.

## Access to Mail

An admin or an owner of the workspace sets the access of each person to Mail.

- With **Read-only**, you can read mail and change nothing.
- With **None**, the app Mail is hidden and you can change nothing in it. Your mail stays on the server, and you get no notification of new mail. This level does not stop a client other than the app from a read of your mail.

With a client other than the app, a person with one of these two levels can still delete for good the mail of a mailbox where they are an owner or a member.

A guest reads no mail, and you cannot add a guest to a shared mailbox. The access level that an admin sets for a guest in Mail changes nothing.

To take the mail of a shared mailbox away from a person, remove the person from that mailbox.

## Find your shared mailboxes

Open **Settings → Shared mailboxes**. The list shows the shared mailboxes that you are a member of. Click a mailbox to see its members and addresses.

An admin or an owner of the workspace sees each shared mailbox in this list, with its name, members and addresses. They can rename and delete it. They read no mail of a mailbox where they are not a member, and the mailbox does not show in Mail. They can add themselves as a member; the audit log records it. A member or a guest of the workspace sees only the shared mailboxes that they are a member of.

## The mail of a removed person

When an admin or an owner of the workspace removes a person and chooses a new owner for their data, the new owner becomes an owner of the personal mailbox of that person, and of each personal mailbox of an earlier removed person that this person was an owner of. A member or a reader of such a mailbox passes no access on, and access through a group does not move on. The audit log records it. With no new owner these mailboxes stay as they are, and each address of the personal mailbox of the removed person closes: mail to it is refused. A new person with the same email name does not get that address: the server gives them the name with a number. An admin or an owner can give them the closed address (see [Closed addresses](#closed-addresses)).

With a new owner, each address of the personal mailbox of the removed person goes to the personal mailbox of the new owner: new mail to it arrives there. The mail that came before stays in the mailbox of the removed person.

Within an hour, the storage of the mailbox counts for the new owner. An inherited mailbox stays with the person named first, while that person can use it. If that person can no longer use the mailbox, it counts for another owner: the one who was added first. A guest does not count. With no owner who is still here, the storage counts only for the organization.

## Make a shared mailbox

Only an admin or an owner of the workspace can make a mailbox.

1. Open **Settings → Shared mailboxes** and click **New shared mailbox**.
2. Type the name and the part of the address before the `@`.
3. Under **Domains**, clear each domain where the mailbox must not have this address. The list has only active domains.
4. To add members, click **Add a person or a group** and choose the role. A new mailbox can have at most 100 members, you included: add more after the create, or add a group.
5. Click **Create**.

If you are not in the list of members, you become an owner of the mailbox.

## Roles

A person or a group can have one of three roles:

- **Owner** can add and remove members, and add and remove addresses.
- **Member** can work with the mail of the mailbox.
- **Reader** can only read the mail.

An admin or an owner of the workspace can also rename and delete the mailbox.

A person in a group gets the role of the group. A person with more than one role has the highest one. To change the people in a group, open **Settings → Groups**.

## Remove a member, or leave

A mailbox must always have an owner. To remove the last owner, first make a different person or group an owner.

An admin or an owner of the workspace leaves a mailbox with **Leave mailbox**. Other people cannot remove their own membership: ask another owner to remove you.

If you are an owner of a mailbox in one way only, you cannot change the row that makes you an owner. A different owner can change it.

## Addresses

A mailbox can have more than one address. Mail to each address arrives in the same mailbox.

To add an address, open the mailbox and click **Add address**. Only an admin or an owner of the workspace can make `*`, `postmaster`, `abuse` or an address with the email name of a person.

To remove an address, click the cross next to it. New mail to it is then refused, also when the domain has a `*` address. The mail that came before stays. To use the address again, add it again. Only an admin, or an owner of both mailboxes, can add it to another mailbox.

An address marked **From the domain rule** comes from the setting of a domain. You cannot remove it here.

## Closed addresses

A removed address is closed: mail to it is refused. An address of a removed person with no new owner is closed too.

An admin or an owner of the workspace can open it again:

1. Open **Settings → Closed addresses**. Type the start of the address in the search box to find it. Each address shows the mailbox that it was in.
2. Click **Open again** to open it in that mailbox, or click **Give to another mailbox** and choose a shared mailbox or a person.
3. The question says where new mail goes. The mail that came before stays in its mailbox.

Think before you open the address of a removed person again: only the members of the old mailbox can read its new mail.

When the email name of a person who is here is a closed address, an admin sees it at the top of **Shared mailboxes** and of **Closed addresses**, with a button to give the address to that person.

The audit log has one entry for each address that is removed, opened again or given to another mailbox. The removal of a person with no new owner has one entry for each address that closes. With a new owner, the addresses go to the mailbox of that owner. The log has one entry for each address, with the old and the new mailbox, and the entry of the new owner of the old mailbox. When a domain is deleted, the entry of each of its addresses shows only the part before the `@`.

## Shared state

The members of a mailbox share its folders and the state of each message. When one person reads, moves or deletes a message, it is read, moved or deleted for all members.

## Delete a mailbox

Open the mailbox, click **Delete mailbox**, and type its name. All mail of the mailbox is deleted for good, for all members.

The mailbox goes away at once, and its addresses are free to use again. No new mail comes into it. The delete of its messages goes on in the background.

A mailbox with more than 500 members cannot be deleted. Remove members first.

## Your own address

Open **Settings → My email** to see the addresses of your personal mailbox. TinyCld makes this mailbox soon after your account is made. This can take one hour.

- **Set as default** chooses your default address.
- **Change name** sets the display name of an address.

## See also

- [Your email addresses](help://mail:addresses)
