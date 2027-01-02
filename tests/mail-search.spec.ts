// The search on the mail screen. The mail comes by SMTP. A search that reads too many rows needs more than 200,000
// messages, so no spec has it; its text is in `lib/search-hits.test.ts`
import {
    expect,
    type login,
    loginAs,
    navigateToPackage,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { change, type Person, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, heading, row, rows, toolbar } from './mail-page'
import { deliver, type Mail } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof withMailbox>[0]

async function send(server: Server, person: Person, mail: Partial<Mail>) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    await deliver(port, {
        from: 'writer@example.test',
        to: person.address,
        subject: 'A subject',
        text: 'A text.',
        ...mail,
    })
}

async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
    await expect(heading(page, 'Inbox')).toBeVisible()
}

const box = (page: Page) => page.getByRole('textbox', { name: 'Search mail' })
const panel = (page: Page) => page.getByRole('dialog', { name: 'Search filters' })
const field = (page: Page, name: string) => panel(page).getByRole('textbox', { name, exact: true })

async function openPanel(page: Page) {
    await button(page, 'Search filters').click()
    await expect(panel(page)).toBeVisible()
}

async function runPanel(page: Page) {
    await panel(page).getByRole('button', { name: 'Search', exact: true }).click()
    await expect(panel(page)).toHaveCount(0)
}

async function choose(page: Page, label: string, option: string) {
    await panel(page)
        .getByRole('button', { name: new RegExp(`^${label}:`) })
        .click()
    await page.getByRole('menuitem', { name: option, exact: true }).click()
}

const clear = (page: Page) => button(page, 'Clear search').click()

async function expectRows(page: Page, ...subjects: string[]) {
    await expect(rows(page)).toHaveCount(subjects.length)
    for (const subject of subjects) await expect(row(page, subject)).toBeVisible()
}

const noMail = (page: Page) => page.getByText('No mail found.')

test('finds mail by word, sender, subject, body, date, attachment and folder', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, person, {
        from: 'ann@example.test',
        subject: 'Quarterly plan',
        text: 'The budget for zebrafish.',
    })
    await send(server, person, {
        from: 'bob@example.test',
        subject: 'Lunch',
        text: 'Pizza with the quarterly notes.',
    })
    await send(server, person, {
        subject: 'Files',
        text: 'The report.',
        attachments: [{ name: 'numbers.txt', type: 'text/plain', content: 'data' }],
    })
    await send(server, person, { subject: 'Old stuff', text: 'A zebrafish of last year.' })
    await change(server, person, 'Old stuff', { folder: 'trash' })
    await openMail(page, person)

    // The start of a word, with the trash, and the words of the text around the hit
    await box(page).fill('zebraf')
    await expectRows(page, 'Quarterly plan', 'Old stuff')
    await expect(row(page, 'Old stuff')).toContainText('Trash')
    await expect(row(page, 'Quarterly plan')).toContainText('budget for zebrafish')
    await box(page).fill('nothinghere')
    await expect(noMail(page)).toBeVisible()

    // A last term of one letter, which the device reads (G200)
    await box(page).fill('budget.z')
    await expectRows(page, 'Quarterly plan')
    await box(page).fill('z')
    await expect(page.getByText('Type 2 or more letters or numbers.')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)

    await clear(page)
    await expect(box(page)).toHaveValue('')
    await expect(rows(page)).toHaveCount(3)

    await openPanel(page)
    await field(page, 'From').fill('bob')
    await runPanel(page)
    await expectRows(page, 'Lunch')

    await clear(page)
    await openPanel(page)
    await field(page, 'Subject').fill('quarterly')
    await runPanel(page)
    await expectRows(page, 'Quarterly plan')

    await clear(page)
    await openPanel(page)
    await field(page, 'Body').fill('quarterly')
    await runPanel(page)
    await expectRows(page, 'Lunch')

    // Two sets of fields
    await openPanel(page)
    await field(page, 'From').fill('ann')
    await field(page, 'Body').fill('zebrafish')
    await runPanel(page)
    await expectRows(page, 'Quarterly plan')

    // A third one is refused
    await openPanel(page)
    await field(page, 'Subject').fill('plan')
    await panel(page).getByRole('button', { name: 'Search', exact: true }).click()
    await expect(
        panel(page).getByText('Use at most 2 of the search box, From, To, Subject and Body')
    ).not.toHaveCount(0)
    await panel(page).getByRole('button', { name: 'Clear filters' }).click()
    await expect(panel(page)).toHaveCount(0)

    await box(page).fill('zebrafish')
    await openPanel(page)
    await choose(page, 'Date within', '1 day')
    await field(page, 'Date').fill('2001-01-01')
    await runPanel(page)
    await expect(noMail(page)).toBeVisible()
    await openPanel(page)
    await field(page, 'Date').fill('')
    await runPanel(page)
    await expectRows(page, 'Quarterly plan', 'Old stuff')

    await openPanel(page)
    await choose(page, 'Search in', 'Trash')
    await runPanel(page)
    await expectRows(page, 'Old stuff')

    await clear(page)
    await box(page).fill('report')
    await openPanel(page)
    await panel(page).getByRole('switch', { name: 'Has attachment' }).click()
    await runPanel(page)
    await expectRows(page, 'Files')
    await box(page).fill('zebrafish')
    await expect(noMail(page)).toBeVisible()

    // Filters with no word: a live query reads them, not the search
    await clear(page)
    await openPanel(page)
    await panel(page).getByRole('switch', { name: 'Has attachment' }).click()
    await runPanel(page)
    await expectRows(page, 'Files')
    await openPanel(page)
    await choose(page, 'Search in', 'Trash')
    await runPanel(page)
    await expect(noMail(page)).toBeVisible()
    await openPanel(page)
    await panel(page).getByRole('switch', { name: 'Has attachment' }).click()
    await runPanel(page)
    await expectRows(page, 'Old stuff')
    await clear(page)
    await openPanel(page)
    await choose(page, 'Date within', '1 day')
    await field(page, 'Date').fill('2001-01-01')
    await runPanel(page)
    await expect(noMail(page)).toBeVisible()
    await openPanel(page)
    await field(page, 'Date').fill('')
    await runPanel(page)
    await expectRows(page, 'Quarterly plan', 'Lunch', 'Files', 'Old stuff')
})

test('a hit opens at its message, and Back and a reload keep the results', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const first = '<first-of-talk@example.test>'
    await send(server, person, {
        subject: 'Talk',
        text: 'The word is pangolin.',
        headers: { 'Message-ID': first },
    })
    await send(server, person, {
        subject: 'Re: Talk',
        text: 'An answer.',
        headers: { 'In-Reply-To': first, References: first },
    })
    await openMail(page, person)
    // Read, so that only the newest card opens by itself
    await row(page, 'Talk').click()
    await expect(heading(page, 'Talk')).toBeVisible()
    await expect(page.getByRole('article')).toHaveCount(2)
    await expect(page.getByRole('img', { name: 'Unread' })).toHaveCount(0)
    await button(page, 'Back').click()

    // Two words, which the address must keep with its space
    await box(page).fill('word pangolin')
    // The list of the inbox has this subject too, with the text of the answer
    const found = async () => {
        await expectRows(page, 'Talk')
        await expect(row(page, 'Talk')).toContainText('pangolin')
    }
    await found()
    await row(page, 'Talk').click()
    await expect(heading(page, 'Talk')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Hide message of / })).toHaveCount(2)

    await button(page, 'Back').click()
    await expect(box(page)).toHaveValue('word pangolin')
    await found()

    // full load: the subject is what a reload keeps
    await page.reload()
    await expect(box(page)).toHaveValue('word pangolin')
    await found()

    // A mail that comes in and matches shows at once
    await send(server, person, { subject: 'More', text: 'The word again: pangolin.' })
    await expectRows(page, 'Talk', 'More')
})

test('shows the newest 10 hits, and more of them on request', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    for (let n = 1; n <= 11; n += 1) {
        await send(server, person, { subject: `Batch ${n}`, text: 'One axolotl.' })
    }
    await openMail(page, person)
    const note = page.getByText('These are the newest 10 hits. Older mail can match.')

    await box(page).fill('axolotl')
    await expect(note).toBeVisible()
    await expect(row(page, 'Batch 11')).toBeVisible()
    await button(page, 'Show more hits').click()
    await expect(note).toHaveCount(0)
    await expect(button(page, 'Show more hits')).toHaveCount(0)
    await expect(row(page, 'Batch 11')).toBeVisible()

    // A folder with no word, which the state rows give
    await clear(page)
    await openPanel(page)
    await choose(page, 'Search in', 'Inbox')
    await runPanel(page)
    await expect(
        page.getByText('These are the newest 10 messages. Older mail can match.')
    ).toBeVisible()
    await expect(rows(page)).toHaveCount(10)
    await button(page, 'Show more hits').click()
    await expect(rows(page)).toHaveCount(11)
})

test('on a phone, the filters are a sheet and a hit has a way back', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, person, { subject: 'Small screen', text: 'A narwhal.' })
    await send(server, person, { subject: 'Other', text: 'A walrus.' })
    await openMail(page, person)
    await page.setViewportSize(PHONE)

    await openPanel(page)
    await field(page, 'Body').fill('narwhal')
    await runPanel(page)
    await expectRows(page, 'Small screen')
    await row(page, 'Small screen').click()
    await expect(heading(page, 'Small screen')).toBeVisible()
    await button(page, 'Back').click()
    await expectRows(page, 'Small screen')
    await clear(page)
    await expectRows(page, 'Small screen', 'Other')
})

// The list is not there while results show, so its keys and its selection must do nothing
test('the keys and the selection of the list do not act on a search', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await send(server, person, { subject: 'Kept', text: 'A lemur.' })
    await send(server, person, { subject: 'Other', text: 'A heron.' })
    await openMail(page, person)
    const selected = page.getByRole('checkbox', { name: /^Select kept$/i })
    await selected.click()
    await expect(toolbar(page)).toBeVisible()

    await box(page).fill('heron')
    await expectRows(page, 'Other')
    await expect(toolbar(page)).toHaveCount(0)
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    // A key in a text box types a letter, so the focus leaves it first
    await box(page).blur()
    // Archive, move to trash and select: none of them has a row to act on
    await page.keyboard.press('j')
    await page.keyboard.press('e')
    await page.keyboard.press('Shift+#')
    await clear(page)

    // The list is back with the selection that it had, and with both threads
    await expectRows(page, 'Kept', 'Other')
    await expect(selected).toBeChecked()
})
