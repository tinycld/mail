// The list of mail and its sidebar: the folders, All Inboxes, the numbers, a live arrival and the mailbox of a removed
// person. The mail comes by SMTP. `mail-list-bulk.spec.ts` has the pages and the drafts
import {
    expect,
    findMember,
    login,
    loginAs,
    navigateToPackage,
    openMembers,
    renameElsewhere,
    test,
} from '@tinycld/core/e2e-helpers'
import { change, mail, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, folder, heading, openBox, row, rows } from './mail-page'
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

test('a lost mailbox is said, and the address loses its name', async ({ page, server }) => {
    // full load: an address of a mailbox that the person does not read, as an old link has it
    await login(page, { startAt: `${server.url}/mail?mailbox=01NOTTHERE&folder=sent` })
    await expect(page.getByText('That mailbox is not there any more.')).toBeVisible()
    await expect(heading(page, 'Sent')).toBeVisible()
    // the address is the subject: the view and the address agree
    await expect(page).not.toHaveURL(/mailbox=/)
    await expect(page.getByText('That mailbox is not there any more.')).toBeVisible()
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

    await login(page)
    await openMembers(page)
    await (await findMember(page, leaver.email)).click()
    await page.getByTestId('member-remove').click()
    await page.getByTestId('member-remove-name').fill(name)
    await page.getByTestId('work-give').click()
    await page.getByRole('textbox', { name: 'Find the new owner', exact: true }).fill(heir.email)
    await page.getByTestId(`heir-${heir.email}`).click()
    await page.getByTestId('member-remove-confirm').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    const context = await browser.newContext()
    const other = await context.newPage()
    await openMail(other, heir)
    await openBox(other, name)
    await expect(row(other, 'Left behind')).toBeVisible()
    await context.close()
})
