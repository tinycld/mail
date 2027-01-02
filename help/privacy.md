---
title: Privacy and pictures
summary: What Mail does with the HTML and the pictures of a message
tags: [privacy, image, tracking, sanitize, security]
order: 90
---

To read a message safely, just open it. You do not have to set anything.

## The text of a message

The server takes scripts, forms, frames and event handlers out of the HTML of a message before you see it. Of the links, only web links and mail links stay. The message shows in a frame that cannot reach the app.

## Pictures from other sites

A sender can use a picture to learn that you opened a message. So your server gets each picture for you:

- The sender sees the address of your server, not yours, and nothing about your browser.
- The sender can still see that the message was opened.
- The server gets pictures only, of at most 10 MB, and no SVG.
- The server does not ask an address of a private network.

## Links

A link is not changed. When you press it, the site of the sender can know that you did.

The app sends no read receipts.

## See also

- [Reading threads](help://mail:reading-threads)
