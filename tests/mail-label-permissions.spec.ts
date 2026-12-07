import { expect, type Page, test } from '@playwright/test'
import { login, navigateToPackage, signInAsCollaborator } from '@tinycld/core/e2e-helpers'

// A shared label (user = '') reaches everybody's items, so only an owner or
// admin may rename or delete it; every member may still see and apply it. A
// member's own labels stay fully theirs. The phone layout opens the same
// label manager dialog with the same logic, so this runs at desktop size only.
//
// "Finance" is a shared label the mail seed creates; no spec changes it.
const SHARED = 'Finance'

async function openLabelManager(page: Page) {
    await navigateToPackage(page, 'mail', { waitFor: page.getByTestId('package-sidebar-mounted') })
    await page.getByLabel('Manage labels').click()
    await expect(page.getByTestId(`label-row-${SHARED}`)).toBeVisible()
}

test.describe('Mail — Label permissions', () => {
    test('a member sees a shared label but cannot rename or delete it', async ({ page }) => {
        const { page: member, close } = await signInAsCollaborator(page)
        try {
            await openLabelManager(member)
            const row = member.getByTestId(`label-row-${SHARED}`)

            await expect(row.getByText('Shared', { exact: true })).toBeVisible()
            await expect(member.getByLabel(`Delete label ${SHARED}`)).toHaveCount(0)
            await row.click()
            await expect(member.getByPlaceholder('Label name')).toHaveCount(0)

            // A label the member adds is their own, so they may change it.
            const mine = `Mine ${Date.now()}`
            await member.getByText('New label...', { exact: true }).click()
            await member.getByPlaceholder('Label name').fill(mine)
            await member.getByPlaceholder('Label name').press('Enter')
            await expect(member.getByLabel(`Delete label ${mine}`)).toBeVisible()
            await expect(
                member.getByTestId(`label-row-${mine}`).getByText('Shared', { exact: true })
            ).toHaveCount(0)
        } finally {
            await close()
        }
    })

    test('an owner may rename and delete a shared label', async ({ page }) => {
        await login(page)
        await openLabelManager(page)
        const row = page.getByTestId(`label-row-${SHARED}`)

        await expect(row.getByText('Shared', { exact: true })).toHaveCount(0)
        await expect(page.getByLabel(`Delete label ${SHARED}`)).toBeVisible()
        await row.click()
        await expect(page.getByPlaceholder('Label name')).toHaveValue(SHARED)
    })
})
