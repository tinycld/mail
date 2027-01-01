// Many drafts and large ones. The seed of mail makes them (`seed.ts`). An environment of its own: they take the longest to
// seed, and each server of a worker makes its own copy of a seed, one after the other
import { expect, test } from '@tinycld/core/e2e-helpers'
import { DRAFTERS } from '../shared/seeded'
import { openDrafts } from './mail-drafts-open'
import { button, folder, row, scrollTo } from './mail-page'
import { E2E_MAIL_SERVER } from './mail-server'

test.use({ ...E2E_MAIL_SERVER, seedEnv: 'test-drafts-many' })

test('drafts come ten at a time, and the list stops after 20 pages', async ({ page }) => {
    await openDrafts(page, DRAFTERS.pages, 'Personal')
    await expect(folder(page, 'Personal', 'Drafts')).toHaveAccessibleName('Drafts 201')
    await expect(row(page, 'Draft 201.')).toBeVisible()
    await scrollTo(page, 'Draft 2.')
    await expect(page.getByText('Use search or a filter to see older mail')).toBeVisible()
    await expect(row(page, 'Draft 1.')).toHaveCount(0)
})

// G156: a page of drafts comes with the texts, so ten large drafts are 10 MiB
test('ten drafts of 1 MiB each give rows or an error, and no endless wait', async ({ page }) => {
    await openDrafts(page, DRAFTERS.large, 'Personal')
    await expect(row(page, 'Large 10.').or(button(page, 'Try again'))).toBeVisible()
})
