// How a spec opens the drafts of a seeded person
import { expect, loginAs, navigateToPackage } from '@tinycld/core/e2e-helpers'
import { SEEDED_PASSWORD, type SeededPerson } from '../shared/seeded'
import { folder, heading, openBox } from './mail-page'

type Page = Parameters<typeof loginAs>[0]

export async function openDrafts(page: Page, person: SeededPerson, mailbox: string) {
    await loginAs(page, person.email, SEEDED_PASSWORD)
    await navigateToPackage(page, 'mail')
    // The own mailbox is open at first. A shared one is closed
    if (mailbox !== 'Personal') await openBox(page, mailbox)
    await folder(page, mailbox, 'Drafts').click()
    await expect(heading(page, 'Drafts')).toBeVisible()
}
