// The list of mail and its sidebar: the folders, All Inboxes, the numbers, the pages and the drafts. Mail comes by SMTP,
// or by the test route of `mailproto` where a test needs many messages or a draft
import {
    expect,
    findMember,
    login,
    loginAs,
    navigateToPackage,
    openMembers,
    PHONE,
    renameElsewhere,
    test,
} from '@tinycld/core/e2e-helpers'
import { change, mail, store, withMailbox } from './mail-box'
import { findRow, insertRows, makeSharedMailbox } from './mail-rows'
import { E2E_MAIL_SERVER } from './mail-server'

test.use(E2E_MAIL_SERVER)

type Page = Parameters<typeof login>[0]

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const row = (page: Page, subject: string) => page.getByRole('button', { name: subject })
const rows = (page: Page) => page.getByTestId('mail-row')
const section = (page: Page, mailbox: string) =>
    page.getByRole('group', { name: mailbox, exact: true })
const folder = (page: Page, mailbox: string, name: string) =>
    section(page, mailbox).getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) })
const allInboxes = (page: Page) => page.getByRole('button', { name: /^All Inboxes( \d+)?$/ })
const unreadOnly = (page: Page) => page.getByRole('button', { name: 'Unread only', exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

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

/** Turns the wheel over the list until the row is there. The list draws only the rows that are near. */
async function scrollTo(page: Page, subject: string) {
    await rows(page).first().hover()
    await expect
        .poll(async () => {
            await page.mouse.wheel(0, 3000)
            return row(page, subject).count()
        })
        .toBeGreaterThan(0)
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

// A page of the list is 95 messages (G201: the list reads messages and groups them)
test('a thread of 300 messages does not hide the threads below it', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    for (let n = 1; n <= 30; n += 1) await store(server, person, `Older ${n}.`)
    const first = `long-${person.id}`
    await store(server, person, 'Long talk', { id: first })
    for (let n = 1; n < 300; n += 1) {
        await store(server, person, 'Re: Long talk', { id: `${first}-${n}`, replyTo: first })
    }

    await openMail(page, person)
    await expect(row(page, 'Long talk')).toContainText('300')
    await expect(row(page, 'Older 30.')).toBeVisible()
    await scrollTo(page, 'Older 1.')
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
    await button(other, name).click()
    await expect(heading(other, 'Inbox')).toBeVisible()
    await expect(row(other, 'Left behind')).toBeVisible()
    await context.close()
})

test('the drafts are rows of their own, ten at a time', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    for (let n = 1; n <= 201; n += 1) {
        await store(server, person, `Draft ${n}.`, { draft: true })
    }

    await openMail(page, person)
    await expect(folder(page, 'Personal', 'Drafts')).toHaveAccessibleName('Drafts 201')
    await folder(page, 'Personal', 'Drafts').click()
    await expect(row(page, 'Draft 201.')).toBeVisible()
    await expect(unreadOnly(page)).toHaveCount(0)
    await scrollTo(page, 'Draft 1.')

    await row(page, 'Draft 1.').click()
    await expect(heading(page, 'Draft 1.')).toBeVisible()
})

// G156: a page of drafts comes with the texts, so ten large drafts are more than 2 MiB
test('ten drafts of 1 MiB each give rows or an error, and no endless wait', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const line = `${'word '.repeat(15)}\r\n`
    const text = line.repeat(Math.ceil((1024 * 1024) / line.length))
    for (let n = 1; n <= 10; n += 1) {
        await store(server, person, `Large ${n}.`, { draft: true, text })
    }

    await openMail(page, person)
    await folder(page, 'Personal', 'Drafts').click()
    await expect(row(page, 'Large 10.').or(button(page, 'Try again'))).toBeVisible()
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('the drawer opens a folder, and the list reads its pages by scroll', async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        for (let n = 1; n <= 130; n += 1) await store(server, person, `Mail ${n}.`)

        // The link to Mail is in the rail of a wide window
        await page.setViewportSize({ width: 1280, height: 720 })
        await openMail(page, person)
        await page.setViewportSize(PHONE)
        await expect(row(page, 'Mail 130.')).toBeVisible()
        await scrollTo(page, 'Mail 1.')

        await button(page, 'Open sidebar').click()
        await folder(page, 'Personal', 'Archive').click()
        await expect(heading(page, 'Archive')).toBeVisible()
        await expect(page.getByText('No mail in Archive', { exact: true })).toBeVisible()
        // The drawer closed
        await expect(folder(page, 'Personal', 'Archive')).toBeHidden()

        await button(page, 'Open sidebar').click()
        await folder(page, 'Personal', 'Inbox').click()
        await expect(row(page, 'Mail 130.')).toBeVisible()
        await row(page, 'Mail 130.').click()
        await expect(heading(page, 'Mail 130.')).toBeVisible()
    })
})
