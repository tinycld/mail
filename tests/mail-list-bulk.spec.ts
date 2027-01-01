// The list with many messages. They come by SMTP, which is the one way to write a message: `mailproto` has no
// submission and no IMAP yet. So the drafts here are the one of its seed
import {
    expect,
    expectTouchSize,
    login,
    loginAs,
    navigateToPackage,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { mail, type Person, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, folder, heading, openBox, row, scrollTo } from './mail-page'
import { deliver } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof mail>[0]

// A few connections at a time: the order of these mails is of no interest
const AT_ONCE = 5

const numbered = (count: number, subject: (n: number) => string) =>
    Array.from({ length: count }, (_, index) => subject(index + 1))

async function inParallel(subjects: string[], send: (subject: string) => Promise<void>) {
    for (let from = 0; from < subjects.length; from += AT_ONCE) {
        await Promise.all(subjects.slice(from, from + AT_ONCE).map(send))
    }
}

/** One thread: a first mail and its replies. */
async function talk(server: Server, person: Person, subject: string, replies: number) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    const root = `<talk-${person.id}-${subject.replaceAll(/\W/g, '')}@example.test>`
    const send = (title: string, headers: Record<string, string>) =>
        deliver(port, {
            from: 'writer@example.test',
            to: person.address,
            subject: title,
            text: 'Hello.',
            headers,
        })
    await send(subject, { 'Message-ID': root })
    await inParallel(
        numbered(replies, () => `Re: ${subject}`),
        title => send(title, { 'In-Reply-To': root, References: root })
    )
}

async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

// A page of the list is 95 messages (G201: the list reads messages and groups them)
test('a thread of 300 messages does not hide the threads below it', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await inParallel(
        numbered(30, n => `Older ${n}.`),
        subject => mail(server, person.address, subject)
    )
    await talk(server, person, 'Long talk', 299)

    await openMail(page, person)
    await expect(row(page, 'Long talk')).toContainText('300')
    await expect(row(page, 'Older 30.')).toBeVisible()
    await scrollTo(page, 'Older 1.')
})

test('a draft is a row of its own', async ({ page }) => {
    // The seeded owner is an owner of `support`, which has the one seeded draft
    await login(page)
    await navigateToPackage(page, 'mail')
    await openBox(page, 'support')
    const drafts = folder(page, 'support', 'Drafts')
    await expect(drafts).toHaveAccessibleName('Drafts 1')
    await drafts.click()
    await expect(heading(page, 'Drafts')).toBeVisible()
    await expect(page.getByTestId('mail-row')).toHaveCount(1)
    await expect(button(page, 'Unread only')).toHaveCount(0)
    const subject = await page.getByTestId('mail-row').getByTestId('mail-subject').innerText()
    await page.getByTestId('mail-row').click()
    await expect(heading(page, subject)).toBeVisible()
})

test.describe('on a phone', () => {
    // With a finger, each button is 44 px high
    test.use({ viewport: PHONE, hasTouch: true })

    // 360 messages are more than 3 pages, and 12 rows are fewer than 20
    test('12 long threads are all there with no press', async ({ page, newMember, server }) => {
        const person = await withMailbox(server, await newMember())
        // One after the other: the first one is the oldest, on the last page
        for (const subject of numbered(12, n => `Long ${n}.`)) {
            await talk(server, person, subject, 29)
        }
        // The link to Mail is in the rail of a wide window
        await page.setViewportSize({ width: 1280, height: 720 })
        await openMail(page, person)
        await page.setViewportSize(PHONE)
        await expect(row(page, 'Long 12.')).toBeVisible()
        await scrollTo(page, 'Long 1.')
        await expect(button(page, 'Show older mail')).toHaveCount(0)
    })

    test('the drawer opens a folder, and the list reads its pages by scroll', async ({
        page,
        newMember,
        server,
    }) => {
        const person = await withMailbox(server, await newMember())
        await mail(server, person.address, 'Mail 0.')
        await inParallel(
            numbered(129, n => `Mail ${n}.`),
            subject => mail(server, person.address, subject)
        )
        // The link to Mail is in the rail of a wide window
        await page.setViewportSize({ width: 1280, height: 720 })
        await openMail(page, person)
        await page.setViewportSize(PHONE)
        await expect(page.getByTestId('mail-row').first()).toBeVisible()
        // The oldest one is on the second page
        await scrollTo(page, 'Mail 0.')
        for (const name of ['Open sidebar', 'Unread only', 'Open help']) {
            await expectTouchSize(button(page, name))
        }
        // In the dark theme, the line between two unread rows has its own color
        await page.emulateMedia({ colorScheme: 'dark' })
        const first = page.getByTestId('mail-row').first()
        await expect(first).toHaveCSS('background-color', 'rgb(30, 41, 59)')
        await expect(first).not.toHaveCSS('border-bottom-color', 'rgb(30, 41, 59)')

        await button(page, 'Open sidebar').click()
        await folder(page, 'Personal', 'Archive').click()
        await expect(heading(page, 'Archive')).toBeVisible()
        await expect(page.getByText('No mail in Archive', { exact: true })).toBeVisible()
        // The drawer closed
        await expect(folder(page, 'Personal', 'Archive')).toBeHidden()

        await button(page, 'Open sidebar').click()
        await folder(page, 'Personal', 'Inbox').click()
        await page.getByTestId('mail-row').first().click()
        await expect(button(page, 'Back')).toBeVisible()
    })
})
