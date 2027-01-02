// The page of a thread: the body of a hostile mail, its images and files, mark as read, and the way back. The mail comes
// by SMTP. The far server of the pictures is on 127.0.0.1, and the test server may reach that address only
import { createServer, type Server as HttpServer, type IncomingMessage } from 'node:http'
import {
    expect,
    loginAs,
    type NewMember,
    navigateToPackage,
    PHONE,
    setPackageAccess,
    test,
} from '@tinycld/core/e2e-helpers'
import { smtpPort, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, heading, openBox, row, scrollTo } from './mail-page'
import { findRow, insertRows, makeSharedMailbox } from './mail-rows'
import { deliver, deliverAll, type Mail } from './smtp'

// By the process, as the DNS server of the specs. Below the ports of that server
const FAR_PORT = 10_000 + (process.pid % 9_000)
const FAR = `http://127.0.0.1:${FAR_PORT}`

test.use({
    serverSettings: {
        ...E2E_SMTP_SERVER.serverSettings,
        'fetch.allowCidr': '127.0.0.1/32',
        'pkg.mail.imageProxyExtraPort': String(FAR_PORT),
    },
    serverEnv: E2E_SMTP_SERVER.serverEnv,
})

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
)

// One empty page
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF`

let far: HttpServer
const asked: IncomingMessage[] = []

test.beforeAll(async () => {
    await startDns()
    far = createServer((request, response) => {
        asked.push(request)
        response.writeHead(200, {
            'Content-Type': request.url?.startsWith('/picture') ? 'image/png' : 'text/plain',
        })
        response.end(request.url?.startsWith('/picture') ? PNG : 'far page')
    })
    await new Promise<void>(resolve => far.listen(FAR_PORT, '127.0.0.1', resolve))
})

test.afterAll(async () => {
    await new Promise(resolve => far.close(resolve))
    await stopDns()
})

type Page = Parameters<typeof loginAs>[0]
type Server = Parameters<typeof withMailbox>[0]

const fromWriter = (mail: Omit<Mail, 'from'>): Mail => ({ from: 'writer@example.test', ...mail })

const send = (server: Server, mail: Omit<Mail, 'from'>) =>
    deliver(smtpPort(server), fromWriter(mail))

/** Many mails in this order, on one connection: the server limits the connections of one address. */
const sendAll = (server: Server, mails: Omit<Mail, 'from'>[]) =>
    deliverAll(smtpPort(server), mails.map(fromWriter))

async function openMail(page: Page, person: NewMember) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

async function openThread(page: Page, subject: string) {
    await row(page, subject).click()
    await expect(heading(page, subject)).toBeVisible()
}

const cards = (page: Page) => page.getByRole('article')
const body = (page: Page) => page.frameLocator('iframe[title="Message text"]')
const widthOf = (image: ReturnType<ReturnType<typeof body>['getByRole']>) =>
    image.evaluate((node: HTMLImageElement) => node.naturalWidth)

/** How far the frame of the body can scroll sideways. */
const sidewaysInFrame = (page: Page) =>
    body(page)
        .locator('#surface')
        .evaluate(node => node.scrollWidth - node.clientWidth)
const sidewaysOfPage = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

// As a newsletter is made: tables in tables, each with the width of the sender, and no `style`
const NEWSLETTER = `
<table width="600" cellpadding="0" cellspacing="0"><tr><td width="600">
<table width="600" cellpadding="0" cellspacing="0">
<tr><td width="600"><img src="${FAR}/picture.png" width="600" height="80" alt="Banner"></td></tr>
<tr><td nowrap>This line of the news is long, and its sender said that it must not wrap on any screen.</td></tr>
<tr><td>${'Averylongword'.repeat(8)}</td></tr>
<tr><td>End of the news</td></tr>
</table>
</td></tr></table>`

const DATA = `
<table border="1">
<tr>${Array.from({ length: 24 }, (_, n) => `<th nowrap>Column ${n + 1}</th>`).join('')}</tr>
<tr>${Array.from({ length: 24 }, (_, n) => `<td>${n}00</td>`).join('')}</tr>
</table>
<p>End of the data</p>`

const HOSTILE = `
<p>Hostile text</p>
<script>alert('script'); fetch('${FAR}/outside-script')</script>
<img src="nothing:" onerror="alert('onerror')">
<form action="${FAR}/outside-form"><input name="password"><button>Send form</button></form>
<link rel="stylesheet" href="${FAR}/outside-style">
<style>@import url(${FAR}/outside-import); @font-face { font-family: x; src: url(${FAR}/outside-font) } p { font-family: x }</style>
<div style="background: url(${FAR}/outside-background)">Styled</div>
<a href="javascript:alert('link')">Script link</a>
<a href="${FAR}/page">Web link</a>
<img src="${FAR}/picture.png" alt="Remote picture">
<img src="cid:dot@example.test" alt="Inline picture">
`

test('a hostile mail does nothing, and its pictures and web link work', async ({
    page,
    context,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, {
        to: person.address,
        subject: 'Hostile',
        text: 'Hostile text',
        html: HOSTILE,
        attachments: [
            { name: 'dot.png', type: 'image/png', content: PNG, contentId: 'dot@example.test' },
        ],
    })
    const dialogs: string[] = []
    page.on('dialog', dialog => {
        dialogs.push(dialog.message())
        void dialog.dismiss()
    })
    await openMail(page, person)
    // The policy of the app page, which the frame of the body gets too
    const policy = (await page.request.get('/')).headers()['content-security-policy']
    expect(policy).toContain("default-src 'self'")
    await openThread(page, 'Hostile')

    const text = body(page)
    await expect(text.getByText('Hostile text')).toBeVisible()
    await expect(text.getByText('Script link')).toBeVisible()
    await expect(text.getByRole('link', { name: 'Script link' })).toHaveCount(0)
    await expect(text.getByRole('textbox')).toHaveCount(0)
    await expect(text.getByRole('button')).toHaveCount(0)
    for (const name of ['Remote picture', 'Inline picture']) {
        await expect.poll(() => widthOf(text.getByRole('img', { name }))).toBe(1)
    }
    // An inline picture is in the body, so it is not in the files
    await expect(button(page, 'Download dot.png')).toHaveCount(0)

    const opened = context.waitForEvent('page')
    await text.getByRole('link', { name: 'Web link' }).click()
    const other = await opened
    await expect(other.getByText('far page')).toBeVisible()
    expect(await other.evaluate(() => window.opener)).toBeNull()
    await other.close()

    const paths = asked.map(request => request.url)
    expect(paths.filter(path => path?.startsWith('/outside'))).toEqual([])
    // Our server asked for the picture, with nothing of the reader
    const picture = asked.find(request => request.url === '/picture.png')
    expect(picture?.headers['user-agent']).toBe('ferrobase')
    expect(picture?.headers.cookie).toBeUndefined()
    expect(picture?.headers.referer).toBeUndefined()
    // And the reader sent no address of the app with the link
    expect(asked.find(request => request.url === '/page')?.headers.referer).toBeUndefined()
    expect(dialogs).toEqual([])
    await expect(heading(page, 'Hostile')).toBeVisible()
})

test('a picture has a preview, and each file has a download with a safe name', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, {
        to: person.address,
        subject: 'Files',
        text: 'Two files.',
        attachments: [
            { name: 'photo.png', type: 'image/png', content: PNG },
            { name: 'invoice‮fdp.exe', type: 'application/octet-stream', content: 'data' },
            { name: 'one.pdf', type: 'application/pdf', content: PDF },
        ],
    })
    await openMail(page, person)
    await openThread(page, 'Files')
    // A mail with no HTML shows its text
    await expect(page.getByText('Two files.')).toBeVisible()

    await expect(page.getByText('invoicefdp.exe')).toBeVisible()
    await expect(button(page, 'Preview invoicefdp.exe')).toHaveCount(0)
    const download = page.waitForEvent('download')
    await button(page, 'Download invoicefdp.exe').click()
    expect((await download).suggestedFilename()).toBe('invoicefdp.exe')

    await button(page, 'Preview photo.png').click()
    const preview = page.getByTestId('file-preview-modal')
    await expect(preview.getByRole('img', { name: 'photo.png' })).toBeVisible()
    await button(page, 'Close preview').click()
    await expect(preview).toHaveCount(0)

    await button(page, 'Preview one.pdf').click()
    const pages = page.getByRole('dialog', { name: 'one.pdf' })
    await expect(pages.locator('canvas')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(pages).toHaveCount(0)

    const original = page.waitForEvent('download')
    await button(page, 'Download original message').click()
    expect((await original).suggestedFilename()).toBe('message.eml')
})

const threadOfTwo = async (server: Server, to: string) => {
    const first = `<first-${Date.now()}@example.test>`
    await send(server, {
        to,
        subject: 'Talk',
        text: 'The first one.',
        headers: { 'Message-ID': first },
    })
    await send(server, {
        to,
        subject: 'Re: Talk',
        text: 'The answer.',
        headers: { 'In-Reply-To': first, References: first },
    })
}

test('an open message is read after two seconds, and a read one comes closed', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await threadOfTwo(server, person.address)
    await openMail(page, person)
    await row(page, 'Talk').click()

    // Each unread message is open, the newest one first
    await expect(cards(page)).toHaveCount(2)
    await expect(cards(page).first().getByText('The answer.')).toBeVisible()
    await expect(cards(page).last().getByText('The first one.')).toBeVisible()
    await expect(page.getByRole('img', { name: 'Unread' })).toHaveCount(0)

    await button(page, 'Back').click()
    await expect(row(page, 'Talk').getByRole('img', { name: 'Unread' })).toHaveCount(0)

    // Now the last one is open, and the other one opens by a press
    await row(page, 'Talk').click()
    await expect(cards(page).first().getByText('The answer.')).toBeVisible()
    const closed = page.getByRole('button', { name: /^Show message of .* from writer@/ })
    await expect(closed).toContainText('writer@example.test')
    await expect(closed).toContainText('The first one.')
    await closed.click()
    await expect(closed).toHaveCount(0)
    await expect(cards(page).last().getByText('The first one.')).toBeVisible()
})

/** What the page sends that changes a state of a message. */
function sentMarks(page: Page) {
    const sent: string[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => sent.push(String(payload)))
    )
    page.on('request', request => sent.push(request.postData() ?? ''))
    return () => sent.filter(text => text.includes('"update"') && text.includes('mailproto/states'))
}

test('a person who can only read Mail reads a message, and does not mark it', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, {
        to: person.address,
        subject: 'Locked',
        text: 'Still here.',
        html: `<p>Still here.</p><img src="${FAR}/picture.png" alt="Remote picture">`,
    })
    await setPackageAccess(server, person.id, 'mail', 'readonly')
    const marks = sentMarks(page)
    await page.clock.install()
    await openMail(page, person)
    await openThread(page, 'Locked')
    await expect(body(page).getByText('Still here.')).toBeVisible()
    await expect
        .poll(() => widthOf(body(page).getByRole('img', { name: 'Remote picture' })))
        .toBe(1)
    await page.clock.runFor(10_000)
    await button(page, 'Back').click()
    await expect(row(page, 'Locked').getByRole('img', { name: 'Unread' })).toBeVisible()
    expect(marks()).toEqual([])
})

test('a member through a group reads a message and marks it', async ({
    page,
    newMember,
    server,
}) => {
    const person = await newMember()
    const suffix = person.id.slice(-6).toLowerCase()
    const box = `Crew ${suffix}`
    const [group = ''] = await insertRows(server, 'user_groups', [{ name: box }])
    await insertRows(server, 'group_members', [{ group_id: group, user: person.id }])
    const mailbox = await makeSharedMailbox(server, box, [{ group_id: group }], 'member')
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    await insertRows(server, 'mailproto/addresses', [
        { local_part: `crew-${suffix}`, domain: domain.id, mailbox },
    ])
    await send(server, { to: `crew-${suffix}@example.test`, subject: 'For all', text: 'Hi all.' })

    const marks = sentMarks(page)
    await openMail(page, person)
    await openBox(page, box)
    await openThread(page, 'For all')
    await expect(page.getByText('Hi all.')).toBeVisible()
    await expect.poll(() => marks().length).toBeGreaterThan(0)
    await button(page, 'Back').click()
    await expect(row(page, 'For all').getByRole('img', { name: 'Unread' })).toHaveCount(0)
})

// More than the places of a user at the image route, and more than a browser asks of one server at one time
test('a mail with 40 pictures shows each one, a few at a time', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const names = Array.from({ length: 40 }, (_, at) => `Picture ${at + 1}`)
    await send(server, {
        to: person.address,
        subject: 'Gallery',
        text: 'Gallery.',
        html: names
            .map((name, at) => `<img src="${FAR}/picture-${at}.png" alt="${name}" width="20">`)
            .join(''),
    })
    const open = new Set<unknown>()
    let most = 0
    page.on('request', request => {
        if (!request.url().includes('/api/mail/image')) return
        open.add(request)
        most = Math.max(most, open.size)
    })
    page.on('requestfinished', request => open.delete(request))
    page.on('requestfailed', request => open.delete(request))
    await openMail(page, person)
    await openThread(page, 'Gallery')
    const images = body(page).getByRole('img')
    await expect(images).toHaveCount(40)
    await expect
        .poll(() =>
            images.evaluateAll(
                all => all.filter(image => (image as HTMLImageElement).naturalWidth === 1).length
            )
        )
        .toBe(40)
    expect(most).toBeLessThanOrEqual(4)
})

test('a frame that loads again gets a new address for its pictures', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, {
        to: person.address,
        subject: 'Again',
        text: 'Again.',
        html: `<p>Again.</p><img src="${FAR}/picture.png" alt="Remote picture">`,
    })
    const sent: string[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => sent.push(String(payload)))
    )
    const tokens = () => sent.filter(text => text.includes('mail.imageToken')).length
    await openMail(page, person)
    await openThread(page, 'Again')
    const picture = body(page).getByRole('img', { name: 'Remote picture' })
    await expect.poll(() => widthOf(picture)).toBe(1)
    expect(tokens()).toBe(1)
    // As a browser does with a frame that it loads again
    await page.locator('iframe[title="Message text"]').evaluate((frame: HTMLIFrameElement) => {
        const text = frame.srcdoc
        frame.srcdoc = text
    })
    await expect.poll(tokens).toBe(2)
    await expect.poll(() => widthOf(picture)).toBe(1)
})

test('an HTML file downloads, and the app does not render it', async ({
    page,
    context,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, {
        to: person.address,
        subject: 'Page',
        text: 'A page.',
        attachments: [
            { name: 'page.html', type: 'text/html', content: "<script>alert('file')</script>" },
        ],
    })
    const dialogs: string[] = []
    page.on('dialog', dialog => {
        dialogs.push(dialog.message())
        void dialog.dismiss()
    })
    await openMail(page, person)
    await openThread(page, 'Page')
    await expect(page.getByText('page.html')).toBeVisible()
    await expect(button(page, 'Preview page.html')).toHaveCount(0)
    const address = page.url()
    let opened = 0
    context.on('page', () => {
        opened += 1
    })
    const download = page.waitForEvent('download')
    await button(page, 'Download page.html').click()
    expect((await download).suggestedFilename()).toBe('page.html')
    expect([page.url(), opened, dialogs]).toEqual([address, 0, []])
})

// A connection has 100 subscriptions, and each unread message is open
test('a thread with more than 100 open messages shows each one', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const first = `<many-${Date.now()}@example.test>`
    await send(server, {
        to: person.address,
        subject: 'Many',
        text: 'Number 1.',
        headers: { 'Message-ID': first },
    })
    const replies = Array.from({ length: 129 }, (_, index) => ({
        to: person.address,
        subject: 'Re: Many',
        text: `Number ${index + 2}.`,
        headers: { 'In-Reply-To': first, References: first },
    }))
    await sendAll(server, replies)
    await openMail(page, person)
    await openThread(page, 'Many')
    for (let pages = 2; pages <= 6; pages += 1) {
        await button(page, 'Show older messages').click()
        await expect(cards(page)).toHaveCount(Math.min(pages * 25, 130))
    }
    await expect(page.getByText('Number 1.', { exact: true })).toBeVisible()
    await expect(page.getByText('Number 60.', { exact: true })).toBeVisible()
    await expect(button(page, 'Show older messages')).toHaveCount(0)
})

test('a reader does not mark a message as read', async ({ page, newMember, server }) => {
    const person = await newMember()
    const suffix = person.id.slice(-6).toLowerCase()
    const box = `Watch ${suffix}`
    const mailbox = await makeSharedMailbox(server, box, [{ user: person.id }], 'reader')
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    await insertRows(server, 'mailproto/addresses', [
        { local_part: `watch-${suffix}`, domain: domain.id, mailbox },
    ])
    await send(server, { to: `watch-${suffix}@example.test`, subject: 'Only look', text: 'Look.' })

    // The server refuses the write of a reader too, and the row then goes back. So the screen alone does not tell whether
    // the app tried: the test reads what the page sends
    const marks = sentMarks(page)

    await page.clock.install()
    await openMail(page, person)
    await openBox(page, box)
    await openThread(page, 'Only look')
    await expect(page.getByText('Look.')).toBeVisible()
    await page.clock.runFor(10_000)
    await button(page, 'Back').click()
    await expect(row(page, 'Only look').getByRole('img', { name: 'Unread' })).toBeVisible()
    expect(marks()).toEqual([])
})

test('the parts of a thread have one left edge, on a wide window and on a phone', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const first = `<edge-${Date.now()}@example.test>`
    await send(server, {
        to: person.address,
        subject: 'Edge',
        text: 'The old one.',
        headers: { 'Message-ID': first },
    })
    await send(server, {
        to: person.address,
        subject: 'Re: Edge',
        text: 'The new one.',
        html: '<p>The new one.</p>',
        headers: { 'In-Reply-To': first, References: first },
    })
    await openMail(page, person)
    await openThread(page, 'Edge')
    await expect(page.getByRole('img', { name: 'Unread' })).toHaveCount(0)
    await button(page, 'Back').click()
    await openThread(page, 'Edge')
    const closed = cards(page).last()
    const parts = [
        cards(page).first().getByText('writer@example.test', { exact: true }),
        body(page).getByText('The new one.'),
        cards(page).first().getByText('Download original message'),
        closed.getByText('writer@example.test', { exact: true }),
        closed.getByText('The old one.'),
    ]
    for (const viewport of [{ width: 1280, height: 800 }, PHONE]) {
        await page.setViewportSize(viewport)
        await expect
            .poll(async () => {
                const boxes = await Promise.all(parts.map(part => part.boundingBox()))
                return new Set(boxes.map(box => Math.round(box?.x ?? -1))).size
            })
            .toBe(1)
    }
})

test('Back shows the list at the place that it had', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    // Enough rows for more than one page of the list
    const mails = Array.from({ length: 40 }, (_, index) => ({
        to: person.address,
        subject: `Mail ${index + 1}.`,
        text: 'Hello.',
    }))
    await sendAll(server, mails)
    await openMail(page, person)
    await expect(row(page, 'Mail 40.')).toBeVisible()
    await scrollTo(page, 'Mail 1.')
    await openThread(page, 'Mail 1.')
    await button(page, 'Back').click()
    await expect(heading(page, 'Inbox')).toBeVisible()
    await expect(row(page, 'Mail 1.')).toBeInViewport()
})

/** Holds each read of messages until `release`, as a slow server does: the rows of a thread come without them. */
async function holdMessages(page: Page) {
    let isHeld = false
    const held: (() => void)[] = []
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            if (!isHeld || !String(message).includes('mailproto/messages')) {
                return upstream.send(message)
            }
            held.push(() => upstream.send(message))
        })
    })
    const hold = () => {
        isHeld = true
    }
    const release = () => {
        isHeld = false
        for (const send of held.splice(0)) send()
    }
    return { hold, release }
}

test('a thread that still loads does not say that it has no subject', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await sendAll(server, [{ to: person.address, subject: 'Slow subject', text: 'Hello.' }])
    const messages = await holdMessages(page)
    await openMail(page, person)
    await expect(row(page, 'Slow subject')).toBeVisible()

    messages.hold()
    await row(page, 'Slow subject').click()
    // The card is there, so the rows of the thread are: only the message that has the subject is not
    await expect(cards(page)).toHaveCount(1)
    await expect(heading(page, '(no subject)')).toHaveCount(0)

    messages.release()
    await expect(heading(page, 'Slow subject')).toBeVisible()
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('a wide mail fits the screen, and Back goes to the list', async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        await send(server, {
            to: person.address,
            subject: 'Wide',
            text: 'Wide.',
            html: `<table width="900"><tr><td>Wide table</td></tr></table>`,
        })
        // The link to Mail is in the rail of a wide window
        await page.setViewportSize({ width: 1280, height: 720 })
        await openMail(page, person)
        await page.setViewportSize(PHONE)
        await openThread(page, 'Wide')
        await expect(body(page).getByText('Wide table')).toBeVisible()
        const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        )
        expect(overflow).toBe(0)
        await button(page, 'Back').click()
        await expect(row(page, 'Wide')).toBeVisible()
    })

    test('the fixed widths of a newsletter give way in a narrow frame, and stay in a wide one', async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        await send(server, {
            to: person.address,
            subject: 'News',
            text: 'News.',
            html: NEWSLETTER,
        })
        await page.setViewportSize({ width: 1280, height: 720 })
        await openMail(page, person)
        await openThread(page, 'News')
        const outer = body(page).locator('table').first()
        await expect.poll(async () => (await outer.boundingBox())?.width).toBe(600)

        await page.setViewportSize(PHONE)
        await expect(body(page).getByText('End of the news')).toBeVisible()
        await expect.poll(() => sidewaysInFrame(page)).toBe(0)
        await expect.poll(() => sidewaysOfPage(page)).toBe(0)
    })

    test('a data table with many columns never scrolls the page sideways', async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        await send(server, { to: person.address, subject: 'Data', text: 'Data.', html: DATA })
        await page.setViewportSize({ width: 1280, height: 720 })
        await openMail(page, person)
        await page.setViewportSize(PHONE)
        await openThread(page, 'Data')
        await expect(body(page).getByText('End of the data')).toBeVisible()
        await expect.poll(() => sidewaysOfPage(page)).toBe(0)
    })
})
