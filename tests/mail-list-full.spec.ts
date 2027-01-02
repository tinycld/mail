// A connection that takes no more subscription. The server takes 100 of one connection, which no test reaches, so the
// test answers in place of it, on the socket of the page: the client then is in the state of a real refusal.
import { expect, loginAs, navigateToPackage, serverSwitch, test } from '@tinycld/core/e2e-helpers'
import { mail, type Person, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, heading, row, scrollTo } from './mail-page'
import { deliverAll } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof loginAs>[0]
type Server = Parameters<typeof mail>[0]

const REFUSAL = { t: 'error', code: 'too_many_subscriptions', message: 'full' }

/**
 * Stands between the page and the server. `fill` makes the connection full with what it holds then: a new subscription
 * is refused until one of them ends. `refuse` refuses each new subscription of a collection. `end` ends the live ones of a
 * collection, as a server does after a new connect.
 */
async function subscriptions(page: Page) {
    const live = new Map<string, string>()
    let most = Number.POSITIVE_INFINITY
    const refused = new Set<string>()
    let toPage = (_text: string) => {}
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        toPage = text => socket.send(text)
        socket.onMessage(message => {
            const { t, id, collection } = JSON.parse(String(message))
            if (t === 'unsub') live.delete(id)
            if (t === 'sub') {
                if (refused.has(collection) || live.size >= most) {
                    socket.send(JSON.stringify({ ...REFUSAL, id }))
                    return
                }
                live.set(id, collection)
            }
            server.send(message)
        })
    })
    return {
        fill() {
            most = live.size
        },
        free() {
            most = Number.POSITIVE_INFINITY
            refused.clear()
        },
        refuse(collection: string) {
            refused.add(collection)
        },
        end(collection: string) {
            for (const [id, of] of live) {
                if (of !== collection) continue
                live.delete(id)
                toPage(JSON.stringify({ ...REFUSAL, id }))
            }
        },
    }
}

async function personWithMail(server: Server, person: Person, count: number) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    const mails = Array.from({ length: count }, (_, at) => ({
        from: 'writer@example.test',
        to: person.address,
        subject: `Mail ${at + 1}.`,
        text: 'Hello.',
    }))
    await deliverAll(port, mails)
}

async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

const notice = (page: Page) => page.getByTestId('mail-list-full')
const stale = (page: Page) => page.getByTestId('mail-list-stale')
const reload = (page: Page) => button(page, 'Load the list again')
const selectAll = (page: Page) => page.getByRole('checkbox', { name: 'Select all' })
const selected = (page: Page, count: number) => page.getByText(`${count} selected`, { exact: true })

/** Selects each row that the list has loaded. */
async function selectLoaded(page: Page, subject: string) {
    await page.getByRole('checkbox', { name: new RegExp(`^Select ${subject}$`, 'i') }).click()
    await selectAll(page).click()
}

/** Turns the wheel over the list until it asked for its next page and the refusal shows. */
async function scrollUntilFull(page: Page) {
    await page.getByTestId('mail-row').first().hover()
    await expect
        .poll(async () => {
            await page.mouse.wheel(0, 3000)
            return notice(page).isVisible()
        })
        .toBe(true)
}

test('a full connection says that new mail does not show, and the list loads again', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    // More than one page of 99 messages
    await personWithMail(server, person, 110)
    const socket = await subscriptions(page)
    await openMail(page, person)
    await expect(row(page, 'Mail 110.')).toBeVisible()

    // The first page only
    await selectLoaded(page, 'Mail 110\\.')
    await expect(selected(page, 99)).toBeVisible()

    socket.fill()
    await scrollUntilFull(page)
    await expect(notice(page)).toContainText('The app cannot load older mail now')
    await expect(selected(page, 99)).toBeVisible()

    // The connection is still full: the list that loads again takes the place of the old one
    await reload(page).click()
    await expect(notice(page)).toHaveCount(0)
    await expect(selected(page, 99)).toBeVisible()
    await button(page, 'Cancel').click()
    await mail(server, person.address, 'Fresh one.')
    await expect(row(page, 'Fresh one.')).toBeVisible()
})

test('after the server ends a subscription, the list says that mail may be missing', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await personWithMail(server, person, 3)
    const socket = await subscriptions(page)
    await openMail(page, person)
    await expect(row(page, 'Mail 3.')).toBeVisible()

    await selectLoaded(page, 'Mail 3\\.')
    await expect(selected(page, 3)).toBeVisible()

    socket.end('mailproto/states')
    await expect(stale(page)).toContainText('New mail may be missing')
    await expect(notice(page)).toHaveCount(0)
    await expect(selected(page, 3)).toBeVisible()
    await reload(page).click()
    await expect(stale(page)).toHaveCount(0)
    await expect(selected(page, 3)).toBeVisible()
    await mail(server, person.address, 'Fresh one.')
    await expect(row(page, 'Fresh one.')).toBeVisible()
    // The new row is not one of the selection
    await expect(selected(page, 3)).toBeVisible()
    await expect(selectAll(page)).toHaveAttribute('aria-checked', 'mixed')
})

test('"Select all" takes the loaded rows, and the count stays true when more load', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    // More than one page of 99 messages
    await personWithMail(server, person, 110)
    await openMail(page, person)
    await selectLoaded(page, 'Mail 110\\.')
    await expect(selected(page, 99)).toBeVisible()
    await expect(selectAll(page)).toHaveAttribute('aria-checked', 'true')

    await scrollTo(page, 'Mail 1.')
    await expect(selected(page, 99)).toBeVisible()
    await expect(selectAll(page)).toHaveAttribute('aria-checked', 'mixed')
    await selectAll(page).click()
    await expect(selected(page, 110)).toBeVisible()
})

test('a next page that waits for the server says so, and comes by itself', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    // More than one page of 99 messages
    await personWithMail(server, person, 110)
    const down = await serverSwitch(page)
    // The app waits longer between its tries at each failure, and the test moves its clock past those waits
    await page.clock.install()
    await openMail(page, person)
    await expect(row(page, 'Mail 110.')).toBeVisible()

    let isGone = false
    const gone = down
        .startAtFrame(frame => frame.t === 'sub' && frame.collection === 'mailproto/states')
        .then(() => {
            isGone = true
        })
    const waiting = page.getByText('Waiting for the server. The next items come when it is back.')
    await page.getByTestId('mail-row').first().hover()
    // The list asks for its next page at its end, and the server goes away with that request
    await expect
        .poll(async () => {
            await page.mouse.wheel(0, 3000)
            return isGone
        })
        .toBe(true)
    await gone
    // The app calls the server away after two checks with no answer, 3 s apart by its clock
    await expect(async () => {
        await page.clock.fastForward(5_000)
        await expect(waiting).toBeVisible({ timeout: 500 })
    }).toPass()
    await expect(button(page, 'Show older mail')).toHaveCount(0)
    await expect(button(page, 'Try again')).toHaveCount(0)

    // A long loss: the app then waits its longest time before the next try
    for (let tries = 0; tries < 8; tries += 1) await page.clock.fastForward(30_000)
    await down.stop()
    // The text ends when the server answers the app again, which is at its next try
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(waiting).toHaveCount(0, { timeout: 500 })
    }).toPass()
    await scrollTo(page, 'Mail 1.')
})

test('a thread says the same when only its messages are ended', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await personWithMail(server, person, 1)
    const socket = await subscriptions(page)
    await openMail(page, person)
    await row(page, 'Mail 1.').click()
    await expect(page.getByRole('article')).toContainText('Download original message')

    socket.end('mailproto/messages')
    await expect(stale(page)).toBeVisible()
    await reload(page).click()
    await expect(stale(page)).toHaveCount(0)
    await expect(page.getByRole('article')).toContainText('Download original message')
})

test('"Try again" of a thread reads it after a refused first load', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await personWithMail(server, person, 1)
    const socket = await subscriptions(page)
    await openMail(page, person)
    await expect(row(page, 'Mail 1.')).toBeVisible()

    socket.refuse('mailproto/messages')
    await row(page, 'Mail 1.').click()
    await expect(page.getByText('This message did not load.')).toBeVisible()
    socket.free()
    // The action of `EmptyState` of core has no role of a button
    await page.getByText('Try again', { exact: true }).click()
    await expect(heading(page, 'Mail 1.')).toBeVisible()
    await expect(page.getByRole('article')).toContainText('Download original message')
})
