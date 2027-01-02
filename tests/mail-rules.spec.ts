// A rule that a person builds in the screen acts on a mail that comes in by SMTP. The mail goes to 127.0.0.1, and the
// only domain is `example.test`.
import {
    expect,
    loginAs,
    navigateToPackage,
    openSettingsItem,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { mail, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, folder, heading, row } from './mail-page'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

test('a rule that the person builds moves a new mail to the archive', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await loginAs(page, person.email, person.password)
    await openSettingsItem(page, 'Rules')

    await page.getByTestId('rule-new').click()
    await page.getByTestId('rule-name').fill('File the reports')
    await page.getByRole('button', { name: /^Trigger: / }).click()
    await page.getByTestId('trigger-option-mail:message-received').click()
    await page.getByRole('button', { name: /^Field: / }).click()
    await page.getByTestId('condition-field-option-subject').click()
    await page.getByRole('button', { name: /^Operator: / }).click()
    await page.getByRole('menuitem', { name: 'contains', exact: true }).click()
    await page.getByRole('textbox', { name: 'Condition value' }).fill('Report')
    await button(page, 'add action').click()
    await page.getByTestId('action-option-mail:move-to-folder').click()
    await page.getByTestId('rule-param-folder').getByRole('button').click()
    await page.getByRole('menuitem', { name: 'archive', exact: true }).click()
    await page.getByTestId('rule-builder-save').click()
    await expect(page.getByTestId('rule-builder')).toHaveCount(0)

    await mail(server, person.address, 'Lunch')
    await mail(server, person.address, 'Report of May')

    const rule = page
        .getByTestId('rule-row')
        .filter({ has: page.getByText('File the reports', { exact: true }) })
    await expect(rule.getByTestId('rule-last-run')).toContainText('Ran')

    await navigateToPackage(page, 'mail')
    await expect(heading(page, 'Inbox')).toBeVisible()
    await expect(row(page, 'Lunch')).toBeVisible()
    await expect(row(page, 'Report of May')).toHaveCount(0)
    await folder(page, 'Personal', 'Archive').click()
    await expect(heading(page, 'Archive')).toBeVisible()
    await expect(row(page, 'Report of May')).toBeVisible()

    // The row of a rule has another form on a phone
    await openSettingsItem(page, 'Rules')
    await page.setViewportSize(PHONE)
    await expect(rule.getByTestId('rule-last-run')).toContainText('Ran')
})
