// The app has Mail, and the app switcher and the keys `t` then `m` open it. Nothing here writes, so the tests share the
// server of the worker
import {
    expect,
    login,
    navigateToPackage,
    openSettings,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'

type Page = Parameters<typeof login>[0]

// The seeded owner has two mailboxes, the own one and the one of the seed of `mailproto`, so Mail opens at All Inboxes
const heading = (page: Page) => page.getByRole('heading', { name: 'All Inboxes', exact: true })

const helpDialog = (page: Page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' })

/** The key comes after a load of the entry of the package. The open list of shortcuts shows it then. */
async function waitForKey(page: Page) {
    // With Shift, as a person types a `?`
    await page.keyboard.press('Shift+?')
    await expect(helpDialog(page).getByText('Go to Mail', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(helpDialog(page)).toHaveCount(0)
}

test('the app opens Mail and shows its heading', async ({ page }) => {
    await login(page)
    await navigateToPackage(page, 'mail')
    await expect(heading(page)).toBeVisible()
})

test('the app opens Mail and shows its heading on a phone', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await login(page)
    await navigateToPackage(page, 'mail')
    await expect(heading(page)).toBeVisible()
})

test('the keys t then m open Mail from another page', async ({ page }) => {
    await login(page)
    await openSettings(page)
    await waitForKey(page)
    await page.keyboard.press('t')
    await page.keyboard.press('m')
    await expect(heading(page)).toBeVisible()
})
