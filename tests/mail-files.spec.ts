// The files of a message: the viewer of core for a picture and a PDF, the downloads, a name that hides its end, and a
// refusal. The mail comes by SMTP
import { readFile } from 'node:fs/promises'
import {
    expect,
    loginAs,
    type NewMember,
    navigateToPackage,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { smtpPort, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, heading, row } from './mail-page'
import { type Attachment, deliver } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
)

// One empty page
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF`

const PICTURE = { name: 'photo.png', type: 'image/png', content: PNG }
const DOCUMENT = { name: 'one.pdf', type: 'application/pdf', content: PDF }

type Page = Parameters<typeof loginAs>[0]
type Server = Parameters<typeof withMailbox>[0]

const viewer = (page: Page) => page.getByTestId('file-preview-modal')

async function openFiles(page: Page, server: Server, member: NewMember, attachments: Attachment[]) {
    const person = await withMailbox(server, member)
    await deliver(smtpPort(server), {
        from: 'writer@example.test',
        to: person.address,
        subject: 'Files',
        text: 'Some files.',
        attachments,
    })
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}

async function openThread(page: Page) {
    await row(page, 'Files').click()
    await expect(heading(page, 'Files')).toBeVisible()
}

async function downloaded(page: Page, press: () => Promise<void>) {
    const started = page.waitForEvent('download')
    await press()
    const done = await started
    return { name: done.suggestedFilename(), bytes: await readFile(await done.path()) }
}

/** Fails when the text is wider than its box, as a text that is cut is. */
async function expectWhole(text: ReturnType<Page['getByText']>) {
    await expect
        .poll(() => text.evaluate(element => element.scrollWidth - element.clientWidth))
        .toBe(0)
    await expect(text).toBeInViewport({ ratio: 1 })
}

test('on a phone, a picture and a PDF have a preview with a download', async ({
    page,
    newMember,
    server,
}) => {
    await openFiles(page, server, await newMember(), [PICTURE, DOCUMENT])
    await page.setViewportSize(PHONE)
    await openThread(page)

    await button(page, 'Preview photo.png').click()
    await expect(viewer(page).getByRole('img', { name: 'photo.png' })).toBeVisible()
    const save = () => viewer(page).getByRole('button', { name: 'Download' }).first().click()
    expect(await downloaded(page, save)).toEqual({ name: 'photo.png', bytes: PNG })
    await button(page, 'Close preview').click()
    await expect(viewer(page)).toHaveCount(0)

    await button(page, 'Preview one.pdf').click()
    await expect(viewer(page).locator('canvas')).toBeVisible()
    expect(await downloaded(page, save)).toEqual({ name: 'one.pdf', bytes: Buffer.from(PDF) })
    await button(page, 'Close preview').click()
    await expect(viewer(page)).toHaveCount(0)
})

test('the end of a long name is in the row, in the viewer and in the saved file', async ({
    page,
    newMember,
    server,
}) => {
    // A picture by its type, so it has a preview; the name says another thing
    const name = `holiday-${'x'.repeat(70)}.png.exe`
    await openFiles(page, server, await newMember(), [{ ...PICTURE, name }])
    await page.setViewportSize(PHONE)
    await openThread(page)

    await expectWhole(page.getByText(name, { exact: true }))
    const save = () => button(page, `Download ${name}`).click()
    expect(await downloaded(page, save)).toEqual({ name, bytes: PNG })

    await button(page, `Preview ${name}`).click()
    await expectWhole(viewer(page).getByText(name, { exact: true }).first())
})

test('a file that the server refuses gives its sentence, and no file', async ({
    page,
    newMember,
    server,
}) => {
    // No part of the server finds a virus, so no mail can be refused for one here: the spec answers for the server.
    // `server/part-access.test.ts` proves which requests the server refuses
    await page.route('**/api/mailproto/messages/*/parts/*', route =>
        route.fulfill({
            status: 403,
            json: { error: { code: 'mail_part_blocked', message: 'This file is blocked.' } },
        })
    )
    let saved = 0
    page.on('download', () => {
        saved += 1
    })
    await openFiles(page, server, await newMember(), [PICTURE])
    await openThread(page)

    await button(page, 'Preview photo.png').click()
    await expect(viewer(page).getByRole('alert')).toHaveText('This file is blocked.')
    // The icons of the buttons are images too, with no name
    await expect(viewer(page).getByRole('img', { name: 'photo.png' })).toHaveCount(0)
    await button(page, 'Close preview').click()

    await button(page, 'Download photo.png').click()
    await expect(page.getByText('This file is blocked.')).toBeVisible()
    expect(saved).toBe(0)
})

test('a sign-out in another tab takes the open viewer away', async ({
    page,
    context,
    newMember,
    server,
}) => {
    await openFiles(page, server, await newMember(), [PICTURE])
    await openThread(page)
    await button(page, 'Preview photo.png').click()
    await expect(viewer(page).getByRole('img', { name: 'photo.png' })).toBeVisible()

    const other = await context.newPage()
    // full load: a second tab of the same sign-in
    await other.goto('/')
    await button(other, 'User menu').click()
    await other.getByRole('menuitem', { name: 'Sign out' }).click()

    await expect(viewer(page)).toHaveCount(0)
    await expect(page.getByRole('img', { name: 'photo.png' })).toHaveCount(0)
})
