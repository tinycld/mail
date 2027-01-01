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
import { deliverOnFew, fromOutside, mail, type Person, smtpPort, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, folder, heading, openBox, row, scrollTo } from './mail-page'
import type { Mail } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof mail>[0]

const numbered = (count: number, subject: (n: number) => string) =>
    Array.from({ length: count }, (_, index) => subject(index + 1))

const numberedMails = (person: Person, count: number, subject: (n: number) => string) =>
    numbered(count, subject).map(title => fromOutside(person.address, title))

/** The first mail of a thread and its replies. */
function talk(person: Person, subject: string, replies: number): [Mail, Mail[]] {
    const root = `<talk-${person.id}-${subject.replaceAll(/\W/g, '')}@example.test>`
    const first = { ...fromOutside(person.address, subject), headers: { 'Message-ID': root } }
    const reply = {
        ...fromOutside(person.address, `Re: ${subject}`),
        headers: { 'In-Reply-To': root, References: root },
    }
    return [first, Array.from({ length: replies }, () => reply)]
}

/** Delivers one thread: the replies come after the first mail, so each one finds it. */
async function deliverTalk(server: Server, person: Person, subject: string, replies: number) {
    const [first, rest] = talk(person, subject, replies)
    await deliverOnFew(smtpPort(server), [first])
    await deliverOnFew(smtpPort(server), rest)
}

async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

// A page of the list is 99 messages (G201: the list reads messages and groups them)
test('a thread of 300 messages does not hide the threads below it', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await deliverOnFew(
        smtpPort(server),
        numberedMails(person, 30, n => `Older ${n}.`)
    )
    await deliverTalk(server, person, 'Long talk', 299)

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
            await deliverTalk(server, person, subject, 29)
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
        await deliverOnFew(
            smtpPort(server),
            numberedMails(person, 129, n => `Mail ${n}.`)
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
