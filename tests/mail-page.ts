// The parts of the mail page that the list specs find and use
import { expect, type login } from '@tinycld/core/e2e-helpers'

type Page = Parameters<typeof login>[0]

export const heading = (page: Page, name: string) =>
    page.getByRole('heading', { name, exact: true })
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export const row = (page: Page, subject: string) => page.getByRole('button', { name: subject })
export const rows = (page: Page) => page.getByTestId('mail-row')
export const section = (page: Page, mailbox: string) =>
    page.getByRole('group', { name: mailbox, exact: true })
export const folder = (page: Page, mailbox: string, name: string) =>
    section(page, mailbox).getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) })

export const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Message actions' })

/**
 * Presses a button of the toolbar, which can be in its More menu. The toolbar draws all its buttons and More, not shown,
 * until it has their widths, and it does so again when a button changes: so only a fitted row says where the button is.
 */
export async function act(page: Page, name: string) {
    const fitted = toolbar(page).locator('[data-testid="toolbar-row"][data-fit-width]')
    const direct = fitted.getByRole('button', { name, exact: true })
    const more = fitted.getByRole('button', { name: /^More/ })
    await expect(direct.or(more).first()).toBeVisible()
    if (await direct.isVisible()) return direct.click()
    await more.click()
    await page.getByRole('menuitem', { name, exact: true }).click()
}

/** Opens the section of a mailbox that is closed, which also shows its inbox. Its name has its number. */
export async function openBox(page: Page, mailbox: string) {
    await section(page, mailbox)
        .getByRole('button', { name: new RegExp(`^${mailbox}( \\d+)?$`) })
        .click()
    await expect(heading(page, 'Inbox')).toBeVisible()
}

/** Turns the wheel over the list until the row is there. The list draws only the rows that are near. */
export const scrollTo = (page: Page, subject: string) => wheelTo(page, subject, 3000)

/** As `scrollTo`, up the list. */
export const scrollBack = (page: Page, subject: string) => wheelTo(page, subject, -3000)

async function wheelTo(page: Page, subject: string, by: number) {
    await rows(page).first().hover()
    await expect
        .poll(
            async () => {
                await page.mouse.wheel(0, by)
                return row(page, subject).count()
            },
            // The wheel turns often: a long list needs a turn for each of its pages
            { intervals: [50] }
        )
        .toBeGreaterThan(0)
}
