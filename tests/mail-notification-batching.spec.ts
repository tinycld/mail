import { expect, test } from '@playwright/test'
import { login, navigateToPackage, openSettingsItem } from '@tinycld/core/e2e-helpers'

// Mail contributes its batching choice under the "New messages" switch in
// Settings → Notifications (manifest notificationTypes[].settings); core
// renders it without knowing the type. The choice shows while the type is on,
// hides when it is off, and keeps what the user picked.
test.describe('Mail — notification batching setting', () => {
    test('shows under New messages while it is on and keeps the choice', async ({ page }) => {
        await login(page)
        await navigateToPackage(page, 'mail')
        await openSettingsItem(page, 'Notifications')

        const row = page.getByTestId('notification-type-mail_new_message')
        await expect(row.getByText('New messages', { exact: true })).toBeVisible()
        const toggle = row.getByRole('switch')
        const modes = page.getByTestId('mail-notify-mode')
        const importantOnly = modes.getByRole('radio', { name: 'Important only' })
        const batched = modes.getByRole('radio', { name: 'All messages (batched)' })

        // On by default, so the choice is shown.
        await expect(toggle).toBeChecked()
        await expect(batched).toBeVisible()

        await importantOnly.click()
        await expect(importantOnly).toBeChecked()

        await toggle.click()
        await expect(toggle).not.toBeChecked()
        await expect(modes).toHaveCount(0)

        await toggle.click()
        await expect(toggle).toBeChecked()
        await expect(importantOnly).toBeChecked()

        // Leave the account as the seed made it, for later specs.
        await batched.click()
        await expect(batched).toBeChecked()
    })
})
