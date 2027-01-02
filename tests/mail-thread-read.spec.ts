// Which messages of an open thread become read: those whose card was on the screen. And what a link shows while it
// looks for its message. The specs that move the time stand it still, so that a busy machine changes nothing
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

/** A thread of unread messages with these texts, the oldest first. */
async function thread(
    server: Server,
    person: Person,
    subject: string,
    texts: string[],
    isHtml = false
) {
    const root = `<${subject}-${person.id}@example.test>`
    await deliverAll(
        smtpPort(server),
        texts.map((text, number) => ({
            ...fromOutside(person.address, number === 0 ? subject : `Re: ${subject}`),
            text,
            html: isHtml ? `<p>${text}</p>` : undefined,
            headers: (number === 0
                ? { 'Message-ID': root }
                : { 'In-Reply-To': root, References: root }) as Record<string, string>,
        }))
    )
}

const words = (number: number) => `Words of number ${number}.`
const many = (count: number) => Array.from({ length: count }, (_, number) => words(number))

async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

const cards = (page: Page) => page.getByRole('article')
const unreadOf = (page: Page, card: number) =>
    cards(page).nth(card).getByRole('img', { name: 'Unread' })

/** Opens the thread with the time standing, and gives the ways to move it. */
async function openStanding(page: Page, person: Person, subject: string, count: number) {
    await page.clock.install()
    await openMail(page, person)
    await expect(row(page, subject)).toBeVisible()
    await page.clock.pauseAt(Date.now() + 1000)
    await row(page, subject).click()
    await expect(async () => {
        await page.clock.runFor(1)
        expect(await cards(page).getByText(/^To: /).count()).toBe(count)
    }).toPass()
}

/** Scrolls a card into the window, and lets the screen see where its cards are. */
async function scrollTo(page: Page, card: number) {
    await cards(page).nth(card).scrollIntoViewIfNeeded()
    await expect(cards(page).nth(card)).toBeInViewport()
    await page.clock.runFor(500)
}

for (const size of [null, PHONE]) {
    const where = size ? 'on a phone' : 'in a wide window'
    test(`a card below the window stays unread until the scroll reaches it, ${where}`, async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        await thread(server, person, 'Below', many(20))
        await openMail(page, person)
        if (size) await page.setViewportSize(size)
        await row(page, 'Below').click()

        await expect(cards(page)).toHaveCount(20)
        await expect(unreadOf(page, 0)).toHaveCount(0)
        await expect(unreadOf(page, 19)).toHaveCount(1)
        await expect(unreadOf(page, 10)).toHaveCount(1)

        await cards(page).nth(19).scrollIntoViewIfNeeded()
        await expect(unreadOf(page, 19)).toHaveCount(0)
        // The scroll passed over it in one step
        await expect(unreadOf(page, 10)).toHaveCount(1)
    })
}

test('a card that leaves the window counts its two seconds again', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Passing', many(20))
    await openStanding(page, person, 'Passing', 20)

    await scrollTo(page, 19)
    await page.clock.runFor(900)
    await scrollTo(page, 0)
    await page.clock.runFor(5000)
    await expect(unreadOf(page, 19)).toHaveCount(1)

    // 1500 ms before and 1500 ms after it left are not two seconds
    await scrollTo(page, 19)
    await page.clock.runFor(1000)
    await expect(unreadOf(page, 19)).toHaveCount(1)
    await scrollTo(page, 0)
    await scrollTo(page, 19)
    await page.clock.runFor(1000)
    await expect(unreadOf(page, 19)).toHaveCount(1)
    await page.clock.runFor(1500)
    await expect(unreadOf(page, 19)).toHaveCount(0)
})

/** What the browser says when the person turns to another tab, and back. */
const setHidden = (page: Page, isHidden: boolean) =>
    page.evaluate(hidden => {
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => (hidden ? 'hidden' : 'visible'),
        })
        document.dispatchEvent(new Event('visibilitychange'))
    }, isHidden)

test('a hidden tab marks nothing', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Away', many(2))
    await openStanding(page, person, 'Away', 2)

    await setHidden(page, true)
    await page.clock.runFor(10_000)
    await expect(unreadOf(page, 0)).toHaveCount(1)
    await setHidden(page, false)
    await page.clock.runFor(2500)
    await expect(unreadOf(page, 0)).toHaveCount(0)
})

test('a card taller than the window is read, and the card below it is not', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const tall = Array.from({ length: 200 }, (_, at) => `Line ${at}.`).join('\n')
    await thread(server, person, 'Tall', [words(0), tall])
    await openMail(page, person)
    await row(page, 'Tall').click()

    await expect(unreadOf(page, 0)).toHaveCount(0)
    await expect(unreadOf(page, 1)).toHaveCount(1)
    await cards(page).nth(1).scrollIntoViewIfNeeded()
    await expect(unreadOf(page, 1)).toHaveCount(0)
})

test('a card whose text did not load is not read', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Failed', many(1), true)
    await page.route('**/api/mailproto/messages/*/html', route => route.fulfill({ status: 500 }))
    await openStanding(page, person, 'Failed', 1)

    await expect(async () => {
        await page.clock.runFor(100)
        expect(await page.getByText('The text did not load.').count()).toBe(1)
    }).toPass()
    await page.clock.runFor(10_000)
    await expect(unreadOf(page, 0)).toHaveCount(1)
    await page.unroute('**/api/mailproto/messages/*/html')
    await button(page, 'Try again').click()
    await expect(async () => {
        await page.clock.runFor(500)
        expect(await unreadOf(page, 0).count()).toBe(0)
    }).toPass()
})

/** The script of the frame of a text, which tells the app the height of the document. */
const FRAME_SCRIPT = '**/html-surface.js'

/** Holds the script of each frame: a text is loaded then, and not drawn yet. */
async function holdFrames(page: Page) {
    let release = () => {}
    const held = new Promise<void>(done => {
        release = done
    })
    let asked = 0
    await page.context().route(FRAME_SCRIPT, async route => {
        asked += 1
        await held
        await route.continue()
    })
    return { release: () => release(), asked: () => asked }
}

test('a card has its loader until its text shows, and is read only after that', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Draws', many(1), true)
    const frames = await holdFrames(page)
    await openStanding(page, person, 'Draws', 1)
    await expect(async () => {
        await page.clock.runFor(100)
        expect(frames.asked()).toBeGreaterThan(0)
    }).toPass()

    // The frame is there with no text yet, below one loader
    const loader = cards(page).first().getByRole('progressbar', { name: 'Loading' })
    await expect(loader).toHaveCount(1)
    await page.clock.runFor(10_000)
    await expect(loader).toHaveCount(1)
    await expect(unreadOf(page, 0)).toHaveCount(1)

    frames.release()
    await expect(page.getByRole('progressbar')).toHaveCount(0)
    await page.clock.runFor(1500)
    await expect(unreadOf(page, 0)).toHaveCount(1)
    await page.clock.runFor(1000)
    await expect(unreadOf(page, 0)).toHaveCount(0)
})

test('a card whose text cannot be shown is not read', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Mute', many(1), true)
    await page.context().route(FRAME_SCRIPT, route => route.abort())
    await openStanding(page, person, 'Mute', 1)

    const sentence = page.getByRole('alert').getByText('This document cannot be shown here.')
    await expect(async () => {
        await page.clock.runFor(500)
        expect(await sentence.count()).toBe(1)
    }).toPass()
    await expect(page.getByRole('progressbar')).toHaveCount(0)
    await page.clock.runFor(10_000)
    await expect(unreadOf(page, 0)).toHaveCount(1)
})

test('a link stays covered until the text of its message shows', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Wait', many(3), true)
    const linkTo = links(page)
    await openMail(page, person)
    await row(page, 'Wait').click()
    await expect(cards(page).first().locator('iframe')).toBeVisible()
    await expect.poll(() => linkTo(1)).toContain('message=')
    const address = linkTo(1)
    await leave(page)

    const frames = await holdFrames(page)
    // The frames wait for their script, so the load of the page does not end
    // full load: a link that a person opens from outside the app
    await page.goto(address, { waitUntil: 'commit' })
    await expect.poll(frames.asked).toBeGreaterThan(0)
    await expect(page.getByRole('progressbar')).toHaveCount(1)
    await expect(cards(page)).toHaveCount(0)

    frames.release()
    const card = cards(page).filter({ has: page.locator(`iframe[srcdoc*="${words(1)}"]`) })
    await expect(card).toBeInViewport()
    await expect(card.getByRole('progressbar')).toHaveCount(0)
})

/** The rows of the socket tell which id has which number. */
function links(page: Page) {
    const numbers = new Map<string, { number: number; thread: string }>()
    page.on('websocket', socket => {
        socket.on('framereceived', ({ payload }) => {
            const frame = JSON.parse(String(payload))
            for (const record of [...(frame.rows ?? []), ...(frame.records ?? [])]) {
                const found = /^Words of number (\d+)\./.exec(record.body_text ?? '')
                if (found)
                    numbers.set(record.id, { number: Number(found[1]), thread: record.thread })
            }
        })
    })
    return (number: number) => {
        const [id, of] = [...numbers].find(([, each]) => each.number === number) ?? []
        if (!id || !of) throw new Error(`no row of number ${number}`)
        return `/a/mail/${of.thread}?in=inbox&message=${id}`
    }
}

const topOf = async (page: Page, number: number) => {
    const card = cards(page).filter({ has: page.locator(`iframe[srcdoc*="${words(number)}"]`) })
    const box = await card.boundingBox()
    return Math.round(box?.y ?? -1)
}

/** Closes the open thread: it can still ask for a text, which is not the request of the link that comes. */
async function leave(page: Page) {
    // full load: the blank page is not a screen of the app
    await page.goto('about:blank')
}

test('a link shows one loader and then its message, which does not move', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Calm', many(40), true)
    const linkTo = links(page)
    await openMail(page, person)
    await row(page, 'Calm').click()
    await expect(cards(page).first().locator('iframe')).toBeVisible()
    const linked = 25
    await expect.poll(() => linkTo(linked)).toContain('message=')
    const address = linkTo(linked)
    await leave(page)

    let release = () => {}
    const held = new Promise<void>(done => {
        release = done
    })
    let asked = 0
    await page.route('**/api/mailproto/messages/*/html', async route => {
        asked += 1
        if (asked === 1) await held
        await route.continue()
    })
    // full load: a link that a person opens from outside the app
    await page.goto(address)
    await expect.poll(() => asked).toBe(1)
    await expect(page.getByRole('progressbar')).toHaveCount(1)
    await expect(cards(page)).toHaveCount(0)
    await expect(page.getByRole('img', { name: 'Unread' })).toHaveCount(0)

    release()
    const card = cards(page).filter({ has: page.locator(`iframe[srcdoc*="${words(linked)}"]`) })
    await expect(card).toBeInViewport()
    // Its text is there: the other cards load after it
    await expect(card.getByRole('progressbar')).toHaveCount(0)
    const top = await topOf(page, linked)
    // The cards around it load now
    await expect.poll(() => asked).toBeGreaterThan(3)
    // Requests still come while the cards draw, so the two counts are read together
    const texts = page.locator('iframe[title="Message text"]')
    await expect.poll(async () => (await texts.count()) - asked).toBe(0)
    expect(await topOf(page, linked)).toBe(top)
    await expect(card.getByRole('img', { name: 'Unread' })).toHaveCount(0)
})

/** Opens the link to message `linked` of `count` with its text held, and moves the time by the longest wait. */
async function openLate(page: Page, person: Person, subject: string, linked: number) {
    const linkTo = links(page)
    await openMail(page, person)
    await row(page, subject).click()
    await expect(cards(page).first().locator('iframe')).toBeVisible()
    await expect.poll(() => linkTo(linked)).toContain('message=')
    const address = linkTo(linked)
    await leave(page)

    let release = () => {}
    const held = new Promise<void>(done => {
        release = done
    })
    let isAsked = false
    await page.route('**/api/mailproto/messages/*/html', async route => {
        isAsked = true
        await held
        await route.continue()
    })
    await page.clock.install()
    // full load: a link that a person opens from outside the app
    await page.goto(address)
    await expect.poll(() => isAsked).toBe(true)
    return release
}

const topOfCard = async (page: Page, at: number) =>
    Math.round((await cards(page).nth(at).boundingBox())?.y ?? -1)

/** The card comes to `top` and does not move from there. */
async function staysAt(page: Page, at: number, top: number) {
    // The scroll that follows a new size comes one step after it
    await expect.poll(() => topOfCard(page, at)).toBe(top)
    // The time for every later load and scroll
    await page.clock.runFor(2000)
    expect(await topOfCard(page, at)).toBe(top)
}

test('a link does not cover the thread longer than ten seconds, and its card has its own loader', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Slow', many(40), true)
    const release = await openLate(page, person, 'Slow', 25)
    await page.clock.fastForward(5000)
    await expect(cards(page)).toHaveCount(0)

    await page.clock.fastForward(6000)
    // Number 25 of 40 is the 15th card
    const card = cards(page).nth(14)
    await expect(card).toBeInViewport()
    await expect(card.getByRole('progressbar')).toHaveCount(1)
    const top = await topOfCard(page, 14)
    release()
    await expect(card.locator('iframe')).toBeVisible()
    await expect(cards(page).nth(15).locator('iframe')).toBeVisible()
    await staysAt(page, 14, top)
})

test('a linked card near the end of the thread keeps its place when its text grows', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const tall = `${words(1)} ${'A long line of words. '.repeat(600)}`
    await thread(server, person, 'Low', [words(0), tall, ...many(10).slice(2)], true)
    const release = await openLate(page, person, 'Low', 1)
    await page.clock.fastForward(11_000)
    // The second oldest: one card is below it, so it cannot come to the top of the window yet
    const card = cards(page).nth(8)
    await expect(card).toBeInViewport()
    const top = await topOfCard(page, 8)
    release()
    await expect
        .poll(async () => (await card.locator('iframe').boundingBox())?.height ?? 0)
        .toBeGreaterThan(1000)
    await expect(cards(page).nth(9).locator('iframe')).toBeVisible()
    await staysAt(page, 8, top)
})

/** A scroll by the keys of the card that has the focus. */
const byKeys = async (page: Page) => {
    await cards(page)
        .nth(14)
        .getByRole('button', { name: /^Hide message/ })
        .focus()
    await page.keyboard.press('PageDown')
}

/** A drag of the scrollbar, which gives no event but the scroll itself. */
const byScrollbar = (page: Page) =>
    cards(page)
        .first()
        .evaluate(card => {
            let view = card.parentElement
            while (view && view.scrollHeight <= view.clientHeight) view = view.parentElement
            view?.scrollBy(0, 400)
        })

for (const [how, move] of [
    ['with the keys', byKeys],
    ['with the scrollbar', byScrollbar],
] as const) {
    test(`a scroll ${how} ends the follow of a linked card`, async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        await thread(server, person, 'Moved', many(40), true)
        const release = await openLate(page, person, 'Moved', 25)
        await page.clock.fastForward(11_000)
        const card = cards(page).nth(14)
        await expect(card).toBeInViewport()
        const start = await topOfCard(page, 14)

        await move(page)
        await expect.poll(() => topOfCard(page, 14)).toBeLessThan(start - 300)
        release()
        await expect(card.locator('iframe')).toBeVisible()
        await expect(cards(page).nth(16).locator('iframe')).toBeVisible()
        expect(await topOfCard(page, 14)).toBeLessThan(start - 300)
    })
}

test('a key that scrolls nothing does not end the follow of a link', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const tall = `${words(1)} ${'A long line of words. '.repeat(600)}`
    await thread(server, person, 'Keys', [words(0), tall, ...many(10).slice(2)], true)
    const release = await openLate(page, person, 'Keys', 1)
    // The cards are covered, so the keys go to nothing that scrolls
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.clock.fastForward(11_000)
    const card = cards(page).nth(8)
    await expect(card).toBeInViewport()
    const top = await topOfCard(page, 8)
    release()
    await expect
        .poll(async () => (await card.locator('iframe').boundingBox())?.height ?? 0)
        .toBeGreaterThan(1000)
    // Only the follow keeps the card there while the cards above it get their height
    await staysAt(page, 8, top)
})

test('the wait of a link ends when its message is gone or does not load', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await thread(server, person, 'Ends', many(3), true)
    const linkTo = links(page)
    await openMail(page, person)
    await row(page, 'Ends').click()
    await expect(cards(page).first().locator('iframe')).toBeVisible()
    await expect.poll(() => linkTo(0)).toContain('message=')
    const address = linkTo(0)

    // full load: a link to a message that is not in the thread
    await page.goto(address.replace(/message=.*/, 'message=01ZZZZZZZZZZZZZZZZZZZZZZZZ'))
    await expect(cards(page)).toHaveCount(3)

    await page.route('**/api/mailproto/messages/*/html', route => route.fulfill({ status: 500 }))
    // full load: a link to a message whose text the server does not give
    await page.goto(address)
    await expect(page.getByText('The text did not load.').first()).toBeVisible()
})
