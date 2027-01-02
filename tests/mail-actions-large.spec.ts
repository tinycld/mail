// An action of more rows than one write takes (900): it runs in two parts. The seed makes the inbox, so one test has
// each case, over one mailbox. A lost connection, one conversation over the bound and more parts are in the unit tests
// of `lib/`
import {
    expect,
    type login,
    loginAs,
    navigateToPackage,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { ACTOR, SEEDED_PASSWORD, TALKS } from '../shared/seeded'
import { act, folder, heading, rows } from './mail-page'
import { E2E_MAIL_SERVER } from './mail-server'

test.use({ ...E2E_MAIL_SERVER, seedEnv: 'test-actions' })

type Page = Parameters<typeof login>[0]

const STOPPED = '864 of 912 messages changed. 48 did not change.'

const toast = (page: Page, text: string) => page.getByTestId('toast-card').filter({ hasText: text })
const selectAll = (page: Page) => page.getByRole('checkbox', { name: 'Select all' })
const firstBox = (page: Page) => page.getByRole('checkbox', { name: /^Select Re: Talk/ }).first()

async function archiveAll(page: Page) {
    await firstBox(page).click()
    await selectAll(page).click()
    await act(page, 'Archive')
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

test('an action of two parts: undo, try again, and a reload on a phone', async ({ page }) => {
    const writes = await controlWrites(page)
    // The second part of an action goes when the first one has its answer, which for 900 rows takes seconds on a slow
    // machine: so a step waits for that write, and then for what the page shows
    const sent = (count: number) => expect.poll(writes.count).toBe(count)
    await loginAs(page, ACTOR.email, SEEDED_PASSWORD)
    await navigateToPackage(page, 'mail')
    await expect(rows(page)).toHaveCount(TALKS.count)
    const stopped = toast(page, STOPPED)

    // The second part fails, and Undo takes the first one back
    await writes.decide(2, 'refuse')
    await archiveAll(page)
    await sent(2)
    await expect(stopped).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    await toast(page, 'Archived').getByRole('button', { name: 'Undo' }).click()
    await expect(rows(page)).toHaveCount(TALKS.count)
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
    await expect(rows(page)).toHaveCount(TALKS.count)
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
