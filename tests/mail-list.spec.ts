// The list of mail and its sidebar: the folders, All Inboxes, the numbers, a live arrival and the mailbox of a removed
// person. The mail comes by SMTP. `mail-list-bulk.spec.ts` has the pages and the drafts
import {
    expect,
    login,
    loginAs,
    navigateToPackage,
    openSettingsItem,
    renameElsewhere,
    test,
} from '@tinycld/core/e2e-helpers'
import { change, mail, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, folder, heading, openBox, row, rows } from './mail-page'
import { removeMember } from './mail-remove'
import { findRow, insertRows, makeSharedMailbox } from './mail-rows'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]

const allInboxes = (page: Page) => page.getByRole('button', { name: /^All Inboxes( \d+)?$/ })
const unreadOnly = (page: Page) => button(page, 'Unread only')

async function openMail(page: Page, person: { email: string; password: string }) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

/** Opens a folder and checks the rows that it has and the rows that it leaves out. */
async function expectFolder(page: Page, name: string, shown: string[], hidden: string[]) {
    await folder(page, 'Personal', name).click()
    await expect(heading(page, name)).toBeVisible()
    for (const subject of shown) await expect(row(page, subject)).toBeVisible()
    await expect(rows(page)).toHaveCount(shown.length)
    for (const subject of hidden) await expect(row(page, subject)).toHaveCount(0)
}

test('each folder of a mailbox shows its mail', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    const subjects = ['Stays', 'Marked', 'Filed away', 'Went out', 'Junked', 'Binned']
    for (const subject of subjects) await mail(server, person.address, subject)
    await change(server, person, 'Marked', { flagged: true })
    await change(server, person, 'Filed away', { folder: 'archive' })
    await change(server, person, 'Went out', { folder: 'sent' })
    await change(server, person, 'Junked', { folder: 'junk' })
    // A starred mail in the trash is not in Starred
    await change(server, person, 'Binned', { folder: 'trash', flagged: true })

    await openMail(page, person)
    await expect(heading(page, 'Inbox')).toBeVisible()
    await expect(row(page, 'Stays')).toBeVisible()

    await expectFolder(page, 'Starred', ['Marked'], ['Stays', 'Binned'])
    await expect(row(page, 'Marked').getByRole('img', { name: 'Starred' })).toBeVisible()
    await expectFolder(page, 'All Mail', ['Stays', 'Marked', 'Filed away', 'Went out'], ['Junked'])
    await expectFolder(page, 'Spam', ['Junked'], ['Stays'])
    await expectFolder(page, 'Trash', ['Binned'], ['Stays'])
    await expectFolder(page, 'Sent', ['Went out'], ['Stays'])
    await expectFolder(page, 'Archive', ['Filed away'], ['Stays'])
    await expectFolder(page, 'Inbox', ['Stays', 'Marked'], ['Junked', 'Binned'])

    await row(page, 'Stays').click()
    await expect(heading(page, 'Stays')).toBeVisible()
})

test('All Inboxes has the mail of each mailbox, with live numbers and an unread filter', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const box = `Desk ${person.id.slice(-6)}`
    const local = `desk-${person.id.slice(-6).toLowerCase()}`
    const mailbox = await makeSharedMailbox(server, box, [{ user: person.id }])
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    await insertRows(server, 'mailproto/addresses', [
        { local_part: local, domain: domain.id, mailbox },
    ])
    await mail(server, person.address, 'For me')
    await mail(server, `${local}@example.test`, 'For the desk')

    await openMail(page, person)
    await expect(heading(page, 'All Inboxes')).toBeVisible()
    await expect(row(page, 'For me')).toContainText('Personal')
    await expect(row(page, 'For the desk')).toContainText(box)
    await expect(allInboxes(page)).toHaveAccessibleName('All Inboxes 2')
    // A closed mailbox shows its number at its name
    await expect(button(page, `${box} 1`)).toBeVisible()

    await mail(server, person.address, 'Just now')
    await expect(row(page, 'Just now')).toBeVisible()
    await expect(allInboxes(page)).toHaveAccessibleName('All Inboxes 3')

    await change(server, person, 'For me', { seen: true })
    await expect(row(page, 'For me').getByRole('img', { name: 'Unread' })).toHaveCount(0)
    await expect(allInboxes(page)).toHaveAccessibleName('All Inboxes 2')
    await expect(folder(page, 'Personal', 'Inbox')).toHaveAccessibleName('Inbox 1')

    await unreadOnly(page).click()
    await expect(unreadOnly(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(row(page, 'For me')).toHaveCount(0)
    await expect(row(page, 'Just now')).toBeVisible()
    await expect(row(page, 'For the desk')).toBeVisible()
    await unreadOnly(page).click()
    await expect(row(page, 'For me')).toBeVisible()
})

test('an admin who is no member of a shared mailbox has it in the settings only', async ({
    page,
    newMember,
    server,
}) => {
    const admin = await withMailbox(server, await newMember('admin'))
    const staff = await newMember()
    const box = `Vault ${admin.id.slice(-6)}`
    const local = `vault-${admin.id.slice(-6).toLowerCase()}`
    const mailbox = await makeSharedMailbox(server, box, [{ user: staff.id }])
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    await insertRows(server, 'mailproto/addresses', [
        { local_part: local, domain: domain.id, mailbox },
    ])
    await mail(server, `${local}@example.test`, 'Not for the admin')
    await mail(server, admin.address, 'For the admin')

    await openMail(page, admin)
    await expect(row(page, 'For the admin')).toBeVisible()
    await expect(folder(page, 'Personal', 'Inbox')).toHaveAccessibleName('Inbox 1')
    await expect(page.getByRole('group', { name: box })).toHaveCount(0)
    // One mailbox only: there is nothing to join
    await expect(allInboxes(page)).toHaveCount(0)
    await expect(row(page, 'Not for the admin')).toHaveCount(0)

    const home = page.url().split('?')[0]
    // full load: an address that names the mailbox, as a person can type it
    await page.goto(`${home}?mailbox=${mailbox}&folder=inbox`)
    await expect(page.getByText('That mailbox is not there any more.')).toBeVisible()
    await expect(row(page, 'Not for the admin')).toHaveCount(0)

    await openSettingsItem(page, 'Shared mailboxes', 'mail')
    await page.getByTestId(`mailbox-row-${box}`).click()
    const drawer = page.getByRole('dialog', { name: box, exact: true })
    await expect(drawer.getByTestId(`mailbox-member-${staff.email}`)).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'Leave mailbox', exact: true })).toHaveCount(0)
})

test('a lost mailbox is said until the next view, and not in the address', async ({ page }) => {
    const notice = page.getByText('That mailbox is not there any more.')
    await login(page)
    await navigateToPackage(page, 'mail')
    await expect(heading(page, 'All Inboxes')).toBeVisible()
    // The build gives the path of the package, and only the app can read it
    const home = page.url().split('?')[0]
    const lost = `${home}?mailbox=01NOTTHERE&folder=sent`
    // full load: an address of a mailbox that the person does not read, as an old link has it
    await page.goto(lost)
    await expect(notice).toBeVisible()
    await expect(heading(page, 'Sent')).toBeVisible()
    // the address is the subject: it has the folder of the view, and no mailbox and no notice
    await expect(page).toHaveURL(`${home}?folder=sent`)
    await folder(page, 'Personal', 'Inbox').click()
    await expect(heading(page, 'Inbox')).toBeVisible()
    await expect(notice).toHaveCount(0)

    // full load: the old link again
    await page.goto(lost)
    await expect(notice).toBeVisible()
    // the address is the subject: the notice shows before the address changes
    await expect(page).toHaveURL(`${home}?folder=sent`)
    // full load: a reload of the address that the view has now
    await page.reload()
    await expect(heading(page, 'Sent')).toBeVisible()
    await expect(notice).toHaveCount(0)
})

test('the new owner of a removed person reads their mailbox under their name', async ({
    page,
    newMember,
    browser,
    server,
}) => {
    const leaver = await withMailbox(server, await newMember())
    const heir = await withMailbox(server, await newMember())
    const name = `Gone ${leaver.id.slice(-6)}`
    await renameElsewhere(server, leaver, name)
    await mail(server, leaver.address, 'Left behind')

    await removeMember(page, { email: leaver.email, name }, heir.email)

    const context = await browser.newContext()
    const other = await context.newPage()
    await openMail(other, heir)
    await openBox(other, name)
    await expect(row(other, 'Left behind')).toBeVisible()
    await context.close()
})
