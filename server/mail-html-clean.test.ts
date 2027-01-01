// What `GET /api/mailproto/messages/<id>/html` takes out of a hostile mail. The screen shows that HTML, so a change of
// these rules in a new server must fail here.
import { newId } from '@ferrobase/client'
import {
    insert,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    testClients,
    untilPasses,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type MailServer, startMailServer } from '../tests/mail-server'
import { deliver } from '../tests/smtp'

const HOSTILE = `<html><head>
<link rel="stylesheet" href="http://far.example.test/s.css">
<style>@import url(http://far.example.test/i.css); @font-face { src: url(http://far.example.test/f) }</style>
<meta http-equiv="refresh" content="0;url=http://far.example.test/">
<base href="http://far.example.test/">
</head><body onload="alert(1)">
<script>alert(1)</script>
<img src="http://far.example.test/p.png" onerror="alert(1)" srcset="http://far.example.test/s.png 2x">
<img src="relative.png"><img src="//far.example.test/x.png">
<form action="http://far.example.test/f"><input name="password"><button formaction="http://far.example.test">Send</button></form>
<iframe src="http://far.example.test/"></iframe><object data="http://far.example.test/o"></object>
<svg><a href="javascript:alert(1)">svg</a></svg>
<a href="javascript:alert(1)">script link</a>
<a href="data:text/html,x">data link</a>
<a href="/a/settings">app link</a>
<a href="tel:+15550100">tel link</a>
<a href="mailto:a@example.test">mail link</a>
<a href="https://far.example.test/page" target="_top">web link</a>
<div style="background: url(http://far.example.test/b.png)">styled</div>
<video poster="http://far.example.test/v.png"><source src="http://far.example.test/v.mp4"></video>
<table background="http://far.example.test/t.png"><tr><td>cell</td></tr></table>
</body></html>`

let mail: MailServer<TestServer>
let clients: ReturnType<typeof testClients>
let admin: SignedInClient

beforeAll(async () => {
    mail = await startMailServer(settings => startCoreServer('test', settings))
    clients = testClients(mail.server)
    admin = await clients.signIn('admin')
    // A shared mailbox of this test, which the admin owns
    const mailbox = newId()
    await insert(admin, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: 'hostile' })
    await insert(admin, 'mailproto/members', {
        id: newId(),
        mailbox,
        user: admin.id,
        role: 'owner',
    })
    const domain = (await rows(admin, 'mailproto/domains')).find(row => row.name === 'example.test')
    await insert(admin, 'mailproto/addresses', {
        id: newId(),
        local_part: 'hostile',
        domain: String(domain?.id),
        mailbox,
    })
    await deliver(mail.smtpPort, {
        from: 'writer@example.test',
        to: 'hostile@example.test',
        subject: 'Hostile',
        text: 'Hostile.',
        html: HOSTILE,
    })
}, 60_000)

afterAll(async () => {
    await clients?.close()
    await mail?.stop()
})

/** The HTML of the hostile mail, as the screen gets it. */
async function cleanedHtml() {
    const id = await untilPasses(async () => {
        const [found] = await rows(admin, 'mailproto/messages')
        if (!found) throw new Error('the mail did not come yet')
        return String(found.id)
    })
    const answer = await admin.fetch(`/api/mailproto/messages/${id}/html`)
    expect(answer.status).toBe(200)
    return await answer.text()
}

test('nothing that runs, sends or loads from outside stays', async () => {
    const html = await cleanedHtml()
    const gone = [
        /<(script|style|link|meta|base|form|input|button|iframe|object|svg|video|source)\b/i,
        /\son[a-z]+=/i,
        /\s(srcset|style|poster|background|formaction|action)="[^"]*far\.example\.test/i,
        /javascript:/i,
        /data:text/i,
    ]
    for (const pattern of gone) expect(html).not.toMatch(pattern)
    // The one address of outside is not in `src`: a remote image waits in `data-src`, and a link waits for a press
    expect(html).not.toMatch(/\ssrc="[^"]*far\.example\.test/)
    expect(html).toContain('data-src="http://far.example.test/p.png"')
})

test('of the links, the web and mail ones stay, and each one gets noopener', async () => {
    const html = await cleanedHtml()
    const targets = [...html.matchAll(/<a\s[^>]*href="([^"]*)"/g)].map(([, href]) => href)
    // `tel:` does not stay
    expect(targets).toEqual(['mailto:a@example.test', 'https://far.example.test/page'])
    for (const [tag] of html.matchAll(/<a\s[^>]*>/g)) {
        expect(tag).toContain('rel="noopener noreferrer"')
    }
})
