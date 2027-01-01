// What the search of the mail screen does when the server refuses or ends it, a hit far down a thread, and the search
// after a change of the person. The mail comes by SMTP. The faults are frames that the spec puts in the socket: no data
// makes the server of a test refuse a search
import {
    expect,
    type login,
    loginAs,
    navigateToPackage,
    signInWith,
    test,
} from '@tinycld/core/e2e-helpers'
import { type Person, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { act, button, heading, row, rows } from './mail-page'
import { deliver, type Mail } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof withMailbox>[0]

async function send(server: Server, person: Person, mail: Partial<Mail>) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    await deliver(port, {
        from: 'writer@example.test',
        to: person.address,
        subject: 'A subject',
        text: 'A text.',
        ...mail,
    })
}

async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
    await expect(heading(page, 'Inbox')).toBeVisible()
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Search mail' })

interface Sub {
    t: string
    id: string
    search?: unknown
    where?: unknown
}

const subOf = (message: string | Buffer): Sub | null => {
    if (typeof message !== 'string') return null
    const frame = JSON.parse(message) as Sub
    return frame.t === 'sub' ? frame : null
}

const SERVER_TEXT = 'SERVER TEXT'

/**
 * Faults of the server for the subscriptions that `isMine` names: `refuse` refuses the next ones, and `end` ends the
 * last one that went to the server. Call before the page loads.
 */
async function faults(page: Page, isMine: (sub: Sub) => boolean) {
    let refusal: string | null = null
    let last = ''
    let tell = (_code: string) => {}
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        const fail = (id: string, code: string) =>
            socket.send(JSON.stringify({ t: 'error', id, code, message: SERVER_TEXT }))
        socket.onMessage(message => {
            const sub = subOf(message)
            if (sub && isMine(sub)) {
                if (refusal) return fail(sub.id, refusal)
                last = sub.id
                tell = code => fail(last, code)
            }
            server.send(message)
        })
    })
    return {
        refuse: (code: string | null) => {
            refusal = code
        },
        end: (code: string) => tell(code),
    }
}

test('a search that the server refuses or ends gives a text of the app and no row', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, person, { subject: 'Found', text: 'A quokka.' })
    const search = await faults(page, sub => sub.search !== undefined)
    await openMail(page, person)
    // The action of an empty state of core has no role
    const retry = page.getByText('Try again', { exact: true })

    search.refuse('invalid_search')
    await box(page).fill('quokka')
    await expect(page.getByText('The search did not run.')).toBeVisible()
    await expect(page.getByText(SERVER_TEXT)).toHaveCount(0)
    search.refuse(null)
    await retry.click()
    await expect(row(page, 'Found')).toBeVisible()

    search.end('too_many_rows')
    await expect(page.getByText('Add a word to your search.')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)
    await expect(page.getByText(SERVER_TEXT)).toHaveCount(0)
    await retry.click()
    await expect(row(page, 'Found')).toBeVisible()
})

test('a list of filters that the server refuses or ends says to add a word', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, person, {
        subject: 'Files',
        attachments: [{ name: 'numbers.txt', type: 'text/plain', content: 'data' }],
    })
    const list = await faults(page, sub =>
        JSON.stringify(sub.where ?? '').includes('has_attachments')
    )
    await openMail(page, person)
    const retry = page.getByText('Try again', { exact: true })
    const runFilter = async () => {
        await button(page, 'Search filters').click()
        const panel = page.getByRole('dialog', { name: 'Search filters' })
        await panel.getByRole('switch', { name: 'Has attachment' }).click()
        await panel.getByRole('button', { name: 'Search', exact: true }).click()
    }

    list.refuse('too_many_rows')
    await runFilter()
    await expect(page.getByText('Add a word to your search.')).toBeVisible()
    list.refuse(null)
    await retry.click()
    await expect(row(page, 'Files')).toBeVisible()

    list.end('too_many_rows')
    await expect(page.getByText('Add a word to your search.')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)
    await retry.click()
    await expect(row(page, 'Files')).toBeVisible()
})

test('a hit far down a thread opens and shows, and a message that is gone loads no more', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const first = '<first-of-long@example.test>'
    await send(server, person, {
        subject: 'Long',
        text: 'The word is okapi.',
        headers: { 'Message-ID': first },
    })
    for (let n = 1; n < 30; n += 1) {
        await send(server, person, {
            subject: 'Re: Long',
            text: `Answer ${n}.`,
            headers: { 'In-Reply-To': first, References: first },
        })
    }
    await openMail(page, person)

    await box(page).fill('okapi')
    // The inbox has one row too, with the text of the newest answer
    await expect(rows(page).first()).toContainText('okapi')
    await rows(page).first().click()
    const linked = page.getByRole('article').filter({ hasText: 'The word is okapi.' })
    await expect(linked).toBeInViewport()

    const gone = page.url().replace(/message=[^&]+/, 'message=01ZZZZZZZZZZZZZZZZZZZZZZZZ')
    // full load: a link to a message that is not in the thread
    await page.goto(gone)
    await expect(heading(page, 'Long')).toBeVisible()
    await expect(button(page, 'Show older messages')).toBeVisible()
})

test('a link into a short thread shows the sender of each closed card', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const first = '<first-of-short@example.test>'
    await send(server, person, {
        subject: 'Short',
        text: 'The word is quoll.',
        headers: { 'Message-ID': first },
    })
    for (let n = 1; n < 4; n += 1) {
        await send(server, person, {
            subject: 'Re: Short',
            text: `Reply ${n}.`,
            headers: { 'In-Reply-To': first, References: first },
        })
    }
    await openMail(page, person)
    await page.getByRole('checkbox', { name: /^Select short/i }).click()
    await act(page, 'Mark as read')
    await expect(rows(page).first().getByRole('img', { name: 'Unread' })).toHaveCount(0)

    await box(page).fill('quoll')
    await expect(rows(page).first()).toContainText('quoll')
    await rows(page).first().click()
    await expect(
        page.getByRole('article').filter({ hasText: 'The word is quoll.' })
    ).toBeInViewport()
    // The newest card and the linked one are open, so two are closed
    const closed = page.getByRole('button', { name: /^Show message of .* from writer@/ })
    await expect(closed).toHaveCount(2)
})

test('a hit far down a long thread reads the newest 25 messages and the open cards', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const first = '<first-of-read@example.test>'
    await send(server, person, {
        subject: 'Read',
        text: 'The word is numbat.',
        headers: { 'Message-ID': first },
    })
    for (let n = 1; n < 30; n += 1) {
        await send(server, person, {
            subject: 'Re: Read',
            text: `Answer ${n}.`,
            headers: { 'In-Reply-To': first, References: first },
        })
    }
    const received: string[] = []
    page.on('websocket', socket =>
        socket.on('framereceived', ({ payload }) => received.push(String(payload)))
    )
    await openMail(page, person)
    await page.getByRole('checkbox', { name: /^Select read/i }).click()
    await act(page, 'Mark as read')
    await expect(rows(page).first().getByRole('img', { name: 'Unread' })).toHaveCount(0)

    await box(page).fill('numbat')
    await expect(rows(page).first()).toContainText('numbat')
    received.length = 0
    await rows(page).first().click()
    const linked = page.getByRole('article').filter({ hasText: 'The word is numbat.' })
    await expect(linked).toBeInViewport()
    await expect(page.getByText('Answer 29.', { exact: true })).toBeVisible()

    // The newest 25 cards (answers 5 to 29) and the open linked one came with their text, and no message between
    const texts = received.join('\n')
    const came = [...texts.matchAll(/Answer (\d+)\./g)].map(found => Number(found[1]))
    expect(texts).toContain('Answer 5.')
    expect(Math.min(...came)).toBe(5)
    await expect(page.getByText('Open to read')).toHaveCount(4)

    // The wheel ends the hold on the linked card: a card that opens after it does not move the view back
    await linked.hover()
    await page.mouse.wheel(0, -10_000)
    await expect(linked).not.toBeInViewport()
    const second = page.getByRole('article').nth(1)
    await second.getByRole('button', { name: /^Show message of/ }).click()
    await expect(second.getByRole('button', { name: /^Hide message of/ })).toBeVisible()
    // The view learns its new size after a layout, and a move back would come then
    await page.evaluate(
        () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    )
    await expect(second).toBeInViewport()
    await expect(linked).not.toBeInViewport()

    // A card with no row reads it when it opens
    const older = page.getByRole('article').nth(25)
    await older.getByRole('button', { name: /^Show message of/ }).click()
    await expect(older).toContainText('Answer 4.')
    await expect(page.getByText('Open to read')).toHaveCount(3)
})

test('the next person does not get the search of the one before', async ({
    page,
    newMember,
    server,
}) => {
    const first = await withMailbox(server, await newMember())
    const second = await withMailbox(server, await newMember())
    await openMail(page, first)
    await box(page).fill('axolotl')
    // the address is the subject: it has the search, which the sign-out keeps
    await expect(page).toHaveURL(/q=axolotl/)

    await button(page, 'User menu').click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await signInWith(page, second.email, second.password)

    await expect(box(page)).toHaveValue('')
    // The sign-in form takes the place of the page, and the browser keeps the address: a reload reads it
    // full load: the search of the address is what a reload reads
    await page.reload()
    await expect(box(page)).toBeVisible()
    // the address is the subject: it must lose the search of the other person
    await expect(page).not.toHaveURL(/axolotl/)
    await expect(box(page)).toHaveValue('')
})
