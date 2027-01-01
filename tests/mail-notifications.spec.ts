// The notification of new mail, from the SMTP delivery to the page of the message, and the two switches. The window of
// 2 minutes passes by the clock of the server.
import {
    expect,
    loginAs,
    type NewMember,
    openSettingsItem,
    openUserMenu,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { isRead, type Person, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, heading } from './mail-page'
import { deliver } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Server = Parameters<typeof withMailbox>[0]
type Page = Parameters<typeof loginAs>[0]

/**
 * Waits for the window of the mailbox. The server answers a delivery before it makes the jobs of the mail, and it keeps
 * the window jobs of earlier tests of the worker: so the name of the job says nothing.
 */
async function windowOpens(server: Server, { mailbox }: Person) {
    await expect
        .poll(async () => (await server.jobs.list()).jobs.map(job => job.key))
        .toContain(`mail-notify-window:${mailbox}`)
}

/** Waits for the window of the delivered mail, and ends it. */
async function endWindow(server: Server, person: Person) {
    await windowOpens(server, person)
    await server.jobs.drain({ withinMs: 150_000 })
}

async function signIn(page: Page, { email, password }: NewMember) {
    await loginAs(page, email, password)
}

/** `isPhone`: the bell is in the More drawer. */
async function opensTheMail(
    page: Page,
    server: Server,
    newMember: () => Promise<NewMember>,
    isPhone = false
) {
    const person = await withMailbox(server, await newMember())
    await signIn(page, person)
    // The server of a worker keeps the window jobs of earlier tests. This mailbox stands for them
    const other = await withMailbox(server, await newMember())
    await deliverToPerson(server, other.address, 'Older news', {})
    await windowOpens(server, other)
    const first = `<lunch-${person.id}@example.test>`
    await deliverToPerson(server, person.address, 'Lunch on Friday', { 'Message-ID': first })
    await endWindow(server, person)

    const notices = page.getByTestId('notification-row')
    await expectUnread(page, isPhone)
    await expect(notices).toContainText('New mail from writer@example.test')
    await expect(notices).toContainText('Lunch on Friday')
    await notices.click()
    await expect(heading(page, 'Lunch on Friday')).toBeVisible()
    // The card of the message is open
    await expect(page.getByText('Download original message')).toHaveCount(1)
    // The page marks it after a short time on the screen, and not when the person leaves before
    await expect.poll(() => isRead(server, person, 'Lunch on Friday')).toBe(true)
    await button(page, 'Back').click()

    await deliverToPerson(server, person.address, 'Re: Lunch on Friday', {
        'In-Reply-To': first,
        References: first,
    })
    await endWindow(server, person)

    // The first message is read and not the newest of its thread, so only the link of its notification opens it
    await expectUnread(page, isPhone)
    await notices.filter({ has: page.getByText('Lunch on Friday', { exact: true }) }).click()
    await expect(heading(page, 'Lunch on Friday')).toBeVisible()
    await expect(page.getByText('Download original message')).toHaveCount(2)
}

async function deliverToPerson(
    server: Server,
    to: string,
    subject: string,
    headers: Record<string, string>
) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    await deliver(port, { from: 'writer@example.test', to, subject, text: 'Hello.', headers })
}

/** Opens the list of notifications, which has one unread. */
async function expectUnread(page: Page, isPhone: boolean) {
    if (isPhone) {
        await expect(page.getByTestId('nav-more')).toHaveAccessibleName(
            'More (1 unread notification)'
        )
        await openUserMenu(page)
    }
    const bell = page.getByTestId('notification-bell')
    await expect(bell).toHaveAccessibleName('Notifications (1 unread)')
    await bell.click()
}

test('new mail gives a notification that opens the mail', async ({ page, server, newMember }) => {
    await opensTheMail(page, server, newMember)
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('new mail gives a notification that opens the mail', async ({
        page,
        server,
        newMember,
    }) => {
        await opensTheMail(page, server, newMember, true)
    })

    test('the switch for known senders stays', async ({ page, newMember }) => {
        await keepsTheSwitch(page, await newMember())
    })
})

async function keepsTheSwitch(page: Page, person: NewMember) {
    await signIn(page, person)
    const known = page.getByRole('switch', { name: 'Only mail from known senders' })
    await openSettingsItem(page, 'New mail notices', 'mail')
    await expect(known).toBeEnabled()
    await expect(known).not.toBeChecked()
    await known.click()
    await expect(known).toBeChecked()
    // full load: the row comes from the server again
    await page.reload()
    await expect(known).toBeChecked()
    await known.click()
    await expect(known).not.toBeChecked()
}

test('the switch for known senders stays, and the type has its switch', async ({
    page,
    newMember,
}) => {
    await keepsTheSwitch(page, await newMember())
    await openSettingsItem(page, 'Notifications')
    await expect(page.getByTestId('notification-type-mail_new_message')).toBeChecked()
})
