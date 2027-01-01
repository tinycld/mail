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
import { mail, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { heading } from './mail-page'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Server = Parameters<typeof withMailbox>[0]
type Page = Parameters<typeof loginAs>[0]

/** Waits for the window of the delivered mail, and ends it. */
async function endWindow(server: Server) {
    await expect
        .poll(async () => (await server.jobs.list()).jobs.map(job => job.name))
        .toContain('mail-notify-window')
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
    await mail(server, person.address, 'Lunch on Friday')
    await endWindow(server)

    const bell = page.getByTestId('notification-bell')
    if (isPhone) {
        await expect(page.getByTestId('nav-more')).toHaveAccessibleName(
            'More (1 unread notification)'
        )
        await openUserMenu(page)
    }
    await expect(bell).toHaveAccessibleName('Notifications (1 unread)')
    await bell.click()
    const notice = page.getByTestId('notification-row')
    await expect(notice).toContainText('New mail from writer@example.test')
    await expect(notice).toContainText('Lunch on Friday')
    await notice.click()
    await expect(heading(page, 'Lunch on Friday')).toBeVisible()
    // The card of the message is open
    await expect(page.getByRole('article')).toContainText('Download original message')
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
