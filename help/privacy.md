---
title: Privacy and image proxy
summary: How Mail protects you from tracking pixels and malicious HTML
tags: [privacy, image, tracking, sanitize, security]
order: 90
---

## The threat

A typical HTML email is full of pixels and external images that load directly from the sender's servers when your mail client renders the message. Senders use this to track:

- **Whether** you opened the email (a 1×1 tracking pixel).
- **When** you opened it (timestamp of the request).
- **Where** you opened it (your IP address, geo-located).
- **What** you opened it with (user agent — desktop vs phone, which browser).
- **How many times** (each open is a separate request).

If you reply or click a link, the link target often includes a unique ID so the sender knows it was specifically *you* who clicked.

Beyond tracking, an unsanitized HTML body can contain `<script>` tags, malicious iframes, forms that try to phish credentials, or styles that overlay legitimate UI.

## What Mail does

Two layers of protection happen automatically — you don't have to configure anything:

### Cleaned HTML

The server takes scripts, forms, frames and event handlers out of the HTML of a message before you see it. A link keeps only a web or mail address. The message then shows in a frame that cannot reach the app.

### Pictures through our server

A picture from another site loads through your server:

- The sender sees the address of your server, not yours, and nothing about your browser.
- The sender can still see that the message was opened, each time.
- The server gets pictures only, of at most 10 MB, and no SVG.
- The server does not ask an address of a private network.

So a 1×1 tracking pixel still loads visually (your message looks the same as in any other client), but the sender's analytics see only your server.

### Outbound limits

One message can have at most 10 MB of attachments in total. This is the message size limit of the mail provider. The web composer refuses a larger message before it sends it. A mail app that sends through SMTP can submit a message of up to 25 MB, but the mail provider can refuse a message that is larger than its limit. To share a larger file, send a link to a Drive file. Stored messages also count toward this server's storage limit — see [Composing](help://mail:composing).

## What Mail doesn't (yet) do

- **Read receipts** — Mail doesn't send these, intentionally.
- **Click-tracking** — sender tracking links still navigate normally if you click them. We don't rewrite links, only images. If you want to know whether a link is tracking you, hover before clicking.
- **Opt-out images entirely** — there's no "always show as text" toggle yet. Workaround: most browsers let you disable image loading; the proxy still serves them, your browser just won't render them.

## See also

- [Reading threads](help://mail:reading-threads)
- [Custom domains](help://mail:custom-domains)
