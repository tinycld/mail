// A list with more than 1,000 messages. The seed of mail makes them (`seed.ts`): by SMTP they take the server longer
// than a hook of a spec has
import { expect, test } from '@tinycld/core/e2e-helpers'
import { LISTER, LONG_TALK, SEEDED_PASSWORD, TIED } from '../shared/seeded'
import { change, mail } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, row, rows, scrollBack, scrollTo } from './mail-page'
import { openMail } from './mail-send'

// With a DNS server: a mail of this test comes by SMTP
test.use({ ...E2E_SMTP_SERVER, seedEnv: 'test-long-list' })
test.beforeAll(startDns)
test.afterAll(stopDns)

// The sign-in of `change` takes the email and the password only
const person = { id: '', email: LISTER.email, password: SEEDED_PASSWORD }

// Mails of one time come in one read: the server does not cut them at the limit of a page
test('more than 100 threads of one time are all read', async ({ page }) => {
    await openMail(page, { email: TIED.email, password: SEEDED_PASSWORD })
    await expect(rows(page).first()).toBeVisible()
    await scrollTo(page, 'Tied 1.')
})

// One long thread, so the rows above the older mail are few to draw and the list reads its pages by itself (ruling 326).
// The older mail is past message 1,000, which is on page 11 and in the second window of the list
test('a list of more than 1,000 messages is read to its end and stays live', async ({
    page,
    server,
}) => {
    await openMail(page, person)
    await expect(row(page, LONG_TALK.subject)).toContainText(String(LONG_TALK.messages))
    await scrollTo(page, 'Older 1.')
    // The end of the list
    await expect(button(page, 'Show older mail')).toHaveCount(0)

    await change(server, person, 'Older 3.', { flagged: true })
    await expect(row(page, 'Older 3.').getByRole('img', { name: 'Starred' })).toBeVisible()
    await change(server, person, 'Older 2.', { folder: 'archive' })
    await expect(row(page, 'Older 2.')).toHaveCount(0)
    await expect(row(page, 'Older 1.')).toBeVisible()

    // The address of a seeded person is their login address
    await mail(server, LISTER.email, 'Fresh one.')
    await scrollBack(page, 'Fresh one.')
    // The list has the subject of a thread in lower case (G221)
    await expect(rows(page).first()).toContainText('Fresh one.', { ignoreCase: true })
})
