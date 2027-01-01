// An action of more rows than one write takes (900): it runs in two parts. The mails come by SMTP, which takes long, so
// one test has each case, over one mailbox. A lost connection, one conversation over the bound and more parts are in the
// unit tests of `lib/`
import {
    expect,
    type login,
    loginAs,
    navigateToPackage,
    newMemberOf,
    PHONE,
    signInOnDevice,
    test,
} from '@tinycld/core/e2e-helpers'
import { type Person, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { act, folder, heading, rows } from './mail-page'
import { deliverAll, type Mail } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof signInOnDevice>[0]

// Two parts: a part holds whole conversations, so 18 of these are the first one, and the last is the second. Many short
// conversations come in faster than few long ones
const THREADS = 19
const MESSAGES = 48
const ALL = THREADS * MESSAGES
// The server takes few connections from one address in a short time
const CONNECTIONS = 4

const STOPPED = '864 of 912 messages changed. 48 did not change.'

/** One conversation: the first mail, then its replies. One connection sends them, so each reply finds the first. */
function conversation(to: string, number: number): Mail[] {
    const subject = `Talk ${number}.`
    const root = `<talk-${number}.${to}>`
    const first: Record<string, string> = { 'Message-ID': root }
    const reply = { 'In-Reply-To': root, References: root }
    return Array.from({ length: MESSAGES }, (_, n) => ({
        from: 'writer@example.test',
        to,
        subject: n === 0 ? subject : `Re: ${subject}`,
        text: 'Hello.',
        headers: n === 0 ? first : reply,
    }))
}

let person: Person

test.beforeAll(async ({ server }) => {
    person = await withMailbox(server, await newMemberOf(server))
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    const talks = Array.from({ length: THREADS }, (_, n) => conversation(person.address, n + 1))
    await Promise.all(
        Array.from({ length: CONNECTIONS }, (_, from) =>
            deliverAll(port, talks.filter((_, n) => n % CONNECTIONS === from).flat())
        )
    )
})

const toast = (page: Page, text: string) => page.getByTestId('toast-card').filter({ hasText: text })
const selectAll = (page: Page) => page.getByRole('checkbox', { name: 'Select all' })
const firstBox = (page: Page) => page.getByRole('checkbox', { name: /^Select talk/i }).first()

async function archiveAll(page: Page) {
    await firstBox(page).click()
    await selectAll(page).click()
    await act(page, 'Archive')
}

/**
 * Waits for the end of the jobs of the delivery. Each mail has one, which writes its arrival row, and they go on after
 * the last mail: a write of the page then waits behind them. Each step must see more rows than the one before.
 */
async function deliveryDone(server: Server) {
    const auth = await signInOnDevice(server, person)
    const arrivals = async () => {
        let count = 0
        let cursor: string | undefined
        do {
            const response = await auth.fetch('/api/ferrobase/v1/records/query', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ collection: 'mail/arrivals', limit: 200, cursor }),
            })
            expect(response.status).toBe(200)
            const page = (await response.json()) as { records: unknown[]; nextCursor?: string }
            count += page.records.length
            cursor = page.records.length === 200 ? page.nextCursor : undefined
        } while (cursor)
        return count
    }
    let done = 0
    while (done < ALL) {
        const before = done
        await expect
            .poll(async () => {
                done = await arrivals()
                return done
            })
            .toBeGreaterThan(before)
    }
}

type Fate = 'hold' | 'refuse'
type Writes = { count: number; fates: Record<number, Fate> }

/**
 * Decides what becomes of a write of the page, by its number from 1 since the load of the page. A held write does not
 * reach the server. This is in the page, on `send` only: `page.routeWebSocket` also takes each frame of the server
 * through the test process, and an action of this size has some 1,700 of them, which then take seconds.
 */
async function controlWrites(page: Page) {
    await page.addInitScript(() => {
        const writes: Writes = { count: 0, fates: {} }
        Object.assign(window, { writes })
        const send = WebSocket.prototype.send
        WebSocket.prototype.send = function (data) {
            const frame = JSON.parse(String(data))
            if (frame.t !== 'write') return send.call(this, data)
            writes.count += 1
            const fate = writes.fates[writes.count]
            if (fate === undefined) return send.call(this, data)
            if (fate === 'hold') return
            const answer = { t: 'error', id: frame.id, code: 'forbidden', message: 'no' }
            const event = new MessageEvent('message', { data: JSON.stringify(answer) })
            // As from the server: after the call of `send` has ended
            setTimeout(() => this.dispatchEvent(event))
        }
    })
    const decide = (write: number, fate: Fate) =>
        page.evaluate(
            ([number, decided]) => {
                ;(window as unknown as { writes: Writes }).writes.fates[number] = decided
            },
            [write, fate] as const
        )
    const count = () => page.evaluate(() => (window as unknown as { writes: Writes }).writes.count)
    return { decide, count }
}

test('an action of two parts: undo, try again, and a reload on a phone', async ({
    page,
    server,
}) => {
    await deliveryDone(server)
    const writes = await controlWrites(page)
    // The second part of an action goes when the first one has its answer, which for 900 rows takes seconds on a slow
    // machine: so a step waits for that write, and then for what the page shows
    const sent = (count: number) => expect.poll(writes.count).toBe(count)
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
    await expect(rows(page)).toHaveCount(THREADS)
    const stopped = toast(page, STOPPED)

    // The second part fails, and Undo takes the first one back
    await writes.decide(2, 'refuse')
    await archiveAll(page)
    await sent(2)
    await expect(stopped).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    await toast(page, 'Archived').getByRole('button', { name: 'Undo' }).click()
    await expect(rows(page)).toHaveCount(THREADS)
    await expect(stopped).toHaveCount(0)

    // The second part fails again, and "Try again" does it
    await writes.decide(5, 'refuse')
    await archiveAll(page)
    await sent(5)
    await expect(stopped).toBeVisible()
    await stopped.getByRole('button', { name: 'Try again' }).click()
    await sent(6)
    await expect(rows(page)).toHaveCount(0)
    await expect(stopped).toHaveCount(0)

    // On a phone, the count of a running action shows, and a reload keeps the first part and does no more
    await folder(page, 'Personal', 'Archive').click()
    await expect(rows(page)).toHaveCount(THREADS)
    await page.setViewportSize(PHONE)
    await writes.decide(8, 'hold')
    await rows(page).first().click({ delay: 700 })
    await selectAll(page).click()
    await act(page, 'Move to inbox')
    await sent(8)
    await expect(toast(page, 'Moving 864 of 912')).toBeVisible()

    await page.reload()
    await expect(heading(page, 'Archive')).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
    // A write of the new page goes after each write of the old one, if there were one. The new page counts from 1
    await rows(page).first().click({ delay: 700 })
    await act(page, 'Add star')
    await expect(rows(page).getByRole('img', { name: 'Starred' })).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    expect(await writes.count()).toBe(1)
})
