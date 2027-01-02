// Which texts a long thread asks the server for, and in what order. The specs count the requests and assert their
// order, never a time
import {
    expect,
    type login,
    loginAs,
    navigateToPackage,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { fromOutside, type Person, smtpPort, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, row } from './mail-page'
import { deliverAll } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof smtpPort>[0]

const COUNT = 60
/** The cards of the first page of a thread. */
const FIRST_PAGE = 25

const words = (number: number) => `Words of number ${number}.`

/** A thread of unread messages, number 0 the oldest. One connection, so they come in order. */
async function thread(
    server: Server,
    person: Person,
    subject: string,
    isHtml: boolean,
    length = COUNT
) {
    const root = `<${subject}-${person.id}@example.test>`
    await deliverAll(
        smtpPort(server),
        Array.from({ length }, (_, number) => ({
            ...fromOutside(person.address, number === 0 ? subject : `Re: ${subject}`),
            text: words(number),
            html: isHtml ? `<p>${words(number)}</p>` : undefined,
            headers: (number === 0
                ? { 'Message-ID': root }
                : { 'In-Reply-To': root, References: root }) as Record<string, string>,
        }))
    )
}

/** What the page asks for, by the number of each message. The rows of the socket tell which id has which number. */
function watch(page: Page) {
    const numbers = new Map<string, { number: number; thread: string }>()
    const asked: number[] = []
    const writes: string[] = []
    page.on('websocket', socket => {
        socket.on('framesent', ({ payload }) => {
            if (JSON.parse(String(payload)).t === 'write') writes.push(String(payload))
        })
        socket.on('framereceived', ({ payload }) => {
            const frame = JSON.parse(String(payload))
            for (const record of [...(frame.rows ?? []), ...(frame.records ?? [])]) {
                const found = /^Words of number (\d+)\./.exec(record.body_text ?? '')
                if (found)
                    numbers.set(record.id, { number: Number(found[1]), thread: record.thread })
            }
        })
    })
    page.on('request', request => {
        const found = /\/api\/mailproto\/messages\/([^/]+)\/html$/.exec(request.url())
        if (found) asked.push(numbers.get(found[1] ?? '')?.number ?? -1)
    })
    const linkTo = (number: number) => {
        const [id, of] = [...numbers].find(([, each]) => each.number === number) ?? []
        if (!id || !of) throw new Error(`no row of number ${number}`)
        return `/a/mail/${of.thread}?in=inbox&message=${id}`
    }
    return { asked, writes, linkTo }
}

/** Holds the answer of the first text that the page asks for, until `release`. */
async function holdFirstText(page: Page) {
    let release = () => {}
    const held = new Promise<void>(done => {
        release = done
    })
    let isFirst = true
    await page.route('**/api/mailproto/messages/*/html', async route => {
        const isHeld = isFirst
        isFirst = false
        if (isHeld) await held
        await route.continue()
    })
    return release
}

async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

const cards = (page: Page) => page.getByRole('article')
const frames = (page: Page) => page.locator('iframe[title="Message text"]')
const textOf = (page: Page, card: number) => cards(page).nth(card).locator('iframe')

/** Waits until each request that the page made has its text on the screen. */
async function allShown(page: Page, asked: number[]) {
    await expect.poll(async () => (await frames(page).count()) - asked.length).toBe(0)
}

test('a thread of mails with text only asks for no HTML', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Plain', false)
    const { asked, writes } = watch(page)
    await openMail(page, person)
    await row(page, 'Plain').click()

    await expect(cards(page)).toHaveCount(FIRST_PAGE)
    // The newest card and the oldest one of the page
    await expect(cards(page).first()).toContainText(words(COUNT - 1))
    await expect(cards(page).last()).toContainText(words(COUNT - FIRST_PAGE))
    await expect(cards(page).filter({ hasText: 'Download original message' })).toHaveCount(
        FIRST_PAGE
    )
    expect(asked).toEqual([])

    // The cards on the screen are marked as read after their two seconds, in one write
    await expect(cards(page).first().getByRole('img', { name: 'Unread' })).toHaveCount(0)
    await expect(cards(page).last().getByRole('img', { name: 'Unread' })).toHaveCount(1)
    expect(writes).toHaveLength(1)
})

const unread = (page: Page) => page.getByRole('img', { name: 'Unread' })

test('a refused write of the marks sends each mark alone', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Refused', false, 3)
    // The server refuses the first write, which has the three marks
    let writes = 0
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.t === 'write') writes += 1
            if (frame.t !== 'write' || writes > 1) return upstream.send(message)
            const answer = { t: 'error', id: frame.id, code: 'forbidden', message: 'no' }
            socket.send(JSON.stringify(answer))
        })
    })
    await openMail(page, person)
    await row(page, 'Refused').click()

    await expect.poll(() => writes).toBe(4)
    await expect(cards(page).getByRole('img', { name: 'Unread' })).toHaveCount(0)
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
})

test('the marks go also when the person leaves before their write', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Left', false, 3)
    const { writes } = watch(page)
    await page.clock.install()
    await openMail(page, person)
    await expect(row(page, 'Left')).toBeVisible()
    // The time stands, and the spec moves it: the write goes 250 ms after the two seconds of the cards
    await page.clock.pauseAt(Date.now() + 1000)
    await row(page, 'Left').click()
    await expect(async () => {
        await page.clock.runFor(1)
        expect(await cards(page).getByText(/^To: /).count()).toBe(3)
    }).toPass()

    // The screen sees where the cards are, which starts their two seconds, and then these end
    await page.clock.runFor(100)
    await page.clock.runFor(2000)
    await button(page, 'Back').click()
    await expect(cards(page)).toHaveCount(0)
    expect(writes).toHaveLength(0)
    await page.clock.runFor(300)

    await expect.poll(() => writes.length).toBe(1)
    await page.clock.resume()
    await expect(row(page, 'Left')).toBeVisible()
    await expect(unread(page)).toHaveCount(0)
})

const GONE = '01ZZZZZZZZZZZZZZZZZZZZZZZZ'

test('a link whose state does not load still shows the texts of the thread', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Broken', true, 3)
    // The server refuses the one list that asks for the state of the linked message
    let refused = 0
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.t !== 'sub' || !JSON.stringify(frame.where ?? '').includes(GONE)) {
                return upstream.send(message)
            }
            refused += 1
            const answer = { t: 'error', id: frame.id, code: 'forbidden', message: 'no' }
            socket.send(JSON.stringify(answer))
        })
    })
    await openMail(page, person)
    await row(page, 'Broken').click()
    await expect(textOf(page, 0)).toBeVisible()

    // full load: a link that a person opens from outside the app
    await page.goto(`${page.url().replace(/[?#].*/, '')}?in=inbox&message=${GONE}`)
    await expect(textOf(page, 0)).toBeVisible()
    expect(refused).toBeGreaterThan(0)
})

for (const size of [null, PHONE]) {
    const where = size ? 'on a phone' : 'in a wide window'
    test(`a long thread asks for the newest text first, and an old one near the screen, ${where}`, async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        await thread(server, person, 'Rich', true)
        const { asked } = watch(page)
        await openMail(page, person)
        if (size) await page.setViewportSize(size)
        const release = await holdFirstText(page)
        await row(page, 'Rich').click()

        // Each card has its message row, and no other text is asked for before the first one ends
        await expect(cards(page).getByText(/^To: /)).toHaveCount(FIRST_PAGE)
        expect(asked).toEqual([COUNT - 1])
        release()
        await expect.poll(() => asked.length).toBeGreaterThan(1)

        await expect(textOf(page, 0)).toBeVisible()
        await expect(cards(page)).toHaveCount(FIRST_PAGE)
        await allShown(page, asked)
        expect(asked[0]).toBe(COUNT - 1)
        expect(asked.length).toBeLessThan(FIRST_PAGE / 2)
        const oldest = COUNT - FIRST_PAGE
        expect(asked).not.toContain(oldest)

        await cards(page).last().scrollIntoViewIfNeeded()
        await expect(textOf(page, FIRST_PAGE - 1)).toBeVisible()
        await allShown(page, asked)
        expect(asked).toContain(oldest)
        // The cards that the scroll passed over did not come near the screen
        expect(asked.length).toBeLessThan(FIRST_PAGE)
    })
}

test('a link to a message in a long thread asks for its text first, and it stays at the top', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Linked', true)
    const { asked, linkTo } = watch(page)
    await openMail(page, person)
    // The rows of the socket give the ids: the thread shows them, and its list reads them
    await row(page, 'Linked').click()
    await expect(textOf(page, 0)).toBeVisible()
    await allShown(page, asked)
    // On the first page of the thread, far from its newest message
    const linked = COUNT - 15
    await expect.poll(() => linkTo(linked)).toContain('message=')
    const address = linkTo(linked)
    // The old page can still ask for a card until it is gone. The new one asks only after its rows come
    page.once('domcontentloaded', () => {
        asked.length = 0
    })
    // full load: a link that a person opens from outside the app
    await page.goto(address)

    const card = cards(page).filter({ has: page.locator(`iframe[srcdoc*="${words(linked)}"]`) })
    await expect(card).toBeInViewport()
    await allShown(page, asked)
    expect(asked[0]).toBe(linked)
    expect(asked).not.toContain(COUNT - 1)
    // Near cards are on both sides of a linked one: three screens of cards, and not the ends of the page
    expect(asked).not.toContain(COUNT - FIRST_PAGE)
    expect(asked.length).toBeLessThan((FIRST_PAGE * 2) / 3)
    // One screen above the linked card holds less than 8 cards: no text of the top of the thread
    expect(Math.max(...asked)).toBeLessThan(linked + 8)
    // The cards above it have their texts now, and it did not move
    await expect(card).toBeInViewport()
})
