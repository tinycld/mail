// A list with more than 1,000 messages. A file of its own: its mails arrive one time, before the test, and take most of
// the time of the hook
import { expect, newMemberOf, test } from '@tinycld/core/e2e-helpers'
import { change, mail, type Person, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { button, row, rows, scrollBack, scrollTo } from './mail-page'
import { deliveryDone, numbered, openMail, sendAll, talk } from './mail-send'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

let person: Person

test.beforeAll(async ({ server }) => {
    person = await withMailbox(server, await newMemberOf(server, 'member'))
    // 1,000 messages are newer than these three
    await sendAll(
        server,
        person,
        numbered(3, n => `Older ${n}.`)
    )
    await talk(server, person, 'Long talk', 999)
})

// One long thread, so the rows above the older mail are few to draw and the list reads its pages by itself (ruling 326).
// The older mail is past message 1,000, which is on page 11 and in the second window of the list
test('a list of more than 1,000 messages is read to its end and stays live', async ({
    page,
    server,
}) => {
    await deliveryDone(server, person, 1003)
    await openMail(page, person)
    await expect(row(page, 'Long talk')).toContainText('1000')
    await scrollTo(page, 'Older 1.')
    // The end of the list
    await expect(button(page, 'Show older mail')).toHaveCount(0)

    await change(server, person, 'Older 3.', { flagged: true })
    await expect(row(page, 'Older 3.').getByRole('img', { name: 'Starred' })).toBeVisible()
    await change(server, person, 'Older 2.', { folder: 'archive' })
    await expect(row(page, 'Older 2.')).toHaveCount(0)
    await expect(row(page, 'Older 1.')).toBeVisible()

    await mail(server, person.address, 'Fresh one.')
    await scrollBack(page, 'Fresh one.')
    // The list has the subject of a thread in lower case (G221)
    await expect(rows(page).first()).toContainText('Fresh one.', { ignoreCase: true })
})
