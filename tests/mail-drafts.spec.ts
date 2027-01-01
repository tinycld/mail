// A draft that opens, and the drafts of another member. The seed of mail makes them (`seed.ts`), so no test here covers
// how a draft is written. Many and large drafts are in `mail-drafts-many.spec.ts`
import { expect, test } from '@tinycld/core/e2e-helpers'
import { DRAFTERS, SHARED } from '../shared/seeded'
import { openDrafts } from './mail-drafts-open'
import { button, heading, row } from './mail-page'
import { removeMember } from './mail-remove'
import { E2E_MAIL_SERVER } from './mail-server'

test.use({ ...E2E_MAIL_SERVER, seedEnv: 'test-drafts' })

test('a draft opens as its text, and Back goes to the drafts', async ({ page }) => {
    await openDrafts(page, DRAFTERS.open, 'Personal')
    await row(page, 'Not sent yet').click()
    await expect(heading(page, 'Not sent yet')).toBeVisible()
    await expect(page.getByText('word word word')).toBeVisible()
    await button(page, 'Back').click()
    await expect(heading(page, 'Drafts')).toBeVisible()
})

test('a draft of another member has the name of that member', async ({ page }) => {
    await openDrafts(page, DRAFTERS.reader, SHARED.team)
    await expect(row(page, 'From the other one.')).toContainText(`Draft of ${DRAFTERS.writer.name}`)
    await expect(row(page, 'From me.')).toBeVisible()
    await expect(row(page, 'From me.')).not.toContainText('Draft of')
})

test('a draft of a removed person keeps their name', async ({ page, browser }) => {
    const { stayer, leaver } = DRAFTERS
    await removeMember(page, leaver, stayer.email)

    const context = await browser.newContext()
    const other = await context.newPage()
    await openDrafts(other, stayer, SHARED.left)
    await expect(row(other, 'Left unsent.')).toContainText(`Draft of ${leaver.name}`)
    await context.close()
})
