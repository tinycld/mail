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

// Two parts: a part holds whole conversations, so 18 of these are the first one, and the last is the second. Many short
// conversations come in faster than few long ones
const THREADS = 19
const MESSAGES = 48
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

type Fate = 'pass' | 'hold' | 'refuse'

/** Decides what becomes of each write of the page, by its number from 1. A held write does not reach the server. */
async function controlWrites(page: Page) {
    const control = { count: 0, fate: (_write: number): Fate => 'pass' }
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.t !== 'write') return upstream.send(message)
            control.count += 1
            const fate = control.fate(control.count)
            if (fate === 'pass') return upstream.send(message)
            if (fate === 'hold') return
            const answer = { t: 'error', id: frame.id, code: 'forbidden', message: 'no' }
            socket.send(JSON.stringify(answer))
        })
    })
    return control
}

test('an action of two parts: undo, try again, and a reload on a phone', async ({ page }) => {
    const writes = await controlWrites(page)
    // The second part of an action goes when the first one has its answer, which for 900 rows takes seconds on a slow
    // machine: so a step waits for that write, and then for what the page shows
    const sent = (count: number) => expect.poll(() => writes.count).toBe(count)
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
    await expect(rows(page)).toHaveCount(THREADS)
    const stopped = toast(page, STOPPED)

    // The second part fails, and Undo takes the first one back
    writes.fate = write => (write === 2 ? 'refuse' : 'pass')
    await archiveAll(page)
    await sent(2)
    await expect(stopped).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    await toast(page, 'Archived').getByRole('button', { name: 'Undo' }).click()
    await expect(rows(page)).toHaveCount(THREADS)
    await expect(stopped).toHaveCount(0)

    // The second part fails again, and "Try again" does it
    writes.fate = write => (write === 5 ? 'refuse' : 'pass')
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
    writes.fate = write => (write === 8 ? 'hold' : 'pass')
    await rows(page).first().click({ delay: 700 })
    await selectAll(page).click()
    await act(page, 'Move to inbox')
    await sent(8)
    await expect(toast(page, 'Moving 864 of 912')).toBeVisible()

    await page.reload()
    await expect(heading(page, 'Archive')).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
    // A write of the new page goes after each write of the old one, if there were one
    await rows(page).first().click({ delay: 700 })
    await act(page, 'Add star')
    await expect(rows(page).getByRole('img', { name: 'Starred' })).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    expect(writes.count).toBe(9)
})
