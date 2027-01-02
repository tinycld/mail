// The actions on threads: from the list, from the page of a thread, with keys, and on a phone
import {
    expect,
    type login,
    loginAs,
    navigateToPackage,
    newUserId,
    ownerOf,
    PHONE,
    setPackageAccess,
    signInWith,
    test,
} from '@tinycld/core/e2e-helpers'
import { change, fromOutside, mail, type Person, smtpPort, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { act, button, folder, heading, openBox, row, rows, section, toolbar } from './mail-page'
import { findRow, insertRows, makeSharedMailbox, updateRow } from './mail-rows'
import { deliver } from './smtp'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof mail>[0]

/** A person with more than one mailbox starts at All Inboxes. */
async function openMail(page: Page, person: Person, title = 'Inbox') {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
    await expect(heading(page, title)).toBeVisible()
}

/** A person with these mails, on the list of the inbox. */
async function withMails(page: Page, server: Server, person: Person, subjects: string[]) {
    for (const subject of subjects) await mail(server, person.address, subject)
    await openMail(page, person)
    await expect(rows(page)).toHaveCount(subjects.length)
}

const box = (page: Page, subject: string) =>
    page.getByRole('checkbox', { name: `Select ${subject}`, exact: true })
const toast = (page: Page, text: string) => page.getByTestId('toast-card').filter({ hasText: text })

/** Gives a shared mailbox its address, and one more person who only reads it. */
async function shareAddress(server: Server, mailbox: string, local: string, reader: string) {
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    await insertRows(server, 'mailproto/addresses', [
        { local_part: local, domain: domain.id, mailbox },
    ])
    await insertRows(server, 'mailproto/members', [{ mailbox, user: reader, role: 'reader' }])
}

async function showFolder(page: Page, name: string) {
    await folder(page, 'Personal', name).click()
    await expect(heading(page, name)).toBeVisible()
}

test('the selected threads move together, and undo puts them back', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await withMails(page, server, person, ['One', 'Two', 'Three'])

    await box(page, 'One').click()
    await box(page, 'Two').click()
    await expect(page.getByText('2 selected')).toBeVisible()
    await act(page, 'Archive')
    await expect(row(page, 'One')).toHaveCount(0)
    await expect(row(page, 'Two')).toHaveCount(0)
    await expect(row(page, 'Three')).toBeVisible()
    await expect(page.getByText('2 selected')).toHaveCount(0)

    await toast(page, 'Archived').getByRole('button', { name: 'Undo' }).click()
    await expect(rows(page)).toHaveCount(3)
})

test('a selection made while an action is on its way stays', async ({
    page,
    newMember,
    server,
}) => {
    let release = () => {}
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            if (JSON.parse(String(message)).t !== 'write') return upstream.send(message)
            release = () => upstream.send(message)
        })
    })
    const person = await withMailbox(server, await newMember())
    await withMails(page, server, person, ['Junk', 'Old'])

    await box(page, 'Junk').click()
    await act(page, 'Report spam')
    await expect(row(page, 'Junk')).toHaveCount(0)
    await box(page, 'Old').click()
    await expect(page.getByText('1 selected')).toBeVisible()
    release()
    await expect(toast(page, 'Reported as spam')).toBeVisible()
    await expect(box(page, 'Old')).toBeChecked()
})

test('select all, mark and star from the list', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await withMails(page, server, person, ['One', 'Two'])

    await box(page, 'One').click()
    await page.getByRole('checkbox', { name: 'Select all' }).click()
    await expect(page.getByText('2 selected')).toBeVisible()
    // The rows stay selected until the action ends, and the toolbar goes then
    await act(page, 'Mark as read')
    await expect(folder(page, 'Personal', 'Inbox')).toHaveAccessibleName('Inbox')
    await expect(toolbar(page)).toHaveCount(0)

    await box(page, 'One').click()
    await act(page, 'Add star')
    await expect(row(page, 'One').getByRole('img', { name: 'Starred' })).toBeVisible()
    await expect(toolbar(page)).toHaveCount(0)

    await box(page, 'One').click()
    await act(page, 'Remove star')
    await expect(row(page, 'One').getByRole('img', { name: 'Starred' })).toHaveCount(0)
    await expect(toolbar(page)).toHaveCount(0)

    await box(page, 'Two').click()
    await act(page, 'Mark as unread')
    await expect(folder(page, 'Personal', 'Inbox')).toHaveAccessibleName('Inbox 1')
})

test('spam and trash from the list, and back to the inbox', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await withMails(page, server, person, ['Junk', 'Old'])

    await box(page, 'Junk').click()
    await act(page, 'Report spam')
    await expect(row(page, 'Junk')).toHaveCount(0)
    await box(page, 'Old').click()
    await act(page, 'Move to trash')
    await expect(row(page, 'Old')).toHaveCount(0)

    await showFolder(page, 'Spam')
    await box(page, 'Junk').click()
    await act(page, 'Not spam')
    await expect(row(page, 'Junk')).toHaveCount(0)
    await showFolder(page, 'Trash')
    await box(page, 'Old').click()
    await act(page, 'Move to inbox')
    await expect(row(page, 'Old')).toHaveCount(0)
    await showFolder(page, 'Inbox')
    await expect(rows(page)).toHaveCount(2)
})

test('a message is deleted forever, and Trash and Spam are emptied, each after a question', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const subjects = ['Gone one', 'Gone two', 'Gone three', 'Junk one', 'Stays here']
    for (const subject of subjects) await mail(server, person.address, subject)
    for (const subject of subjects.slice(0, 3)) {
        await change(server, person, subject, { folder: 'trash' })
    }
    await change(server, person, 'Junk one', { folder: 'junk' })
    await openMail(page, person)
    const asked = (name: string) => page.getByRole('dialog', { name, exact: true })
    const confirm = (title: string, label = title) =>
        asked(title).getByRole('button', { name: label, exact: true }).click()
    // Only Trash and Spam have these
    await expect(button(page, 'Empty Trash')).toHaveCount(0)

    await showFolder(page, 'Trash')
    await box(page, 'Gone one').click()
    await act(page, 'Delete forever')
    await expect(asked('Delete forever')).toContainText('Delete 1 message forever?')
    await asked('Delete forever').getByRole('button', { name: 'Cancel' }).click()
    await expect(row(page, 'Gone one')).toBeVisible()
    await act(page, 'Delete forever')
    await confirm('Delete forever')
    await expect(row(page, 'Gone one')).toHaveCount(0)
    await expect(rows(page)).toHaveCount(2)

    // From the page of a thread, which goes back to the list
    await row(page, 'Gone two').click()
    await act(page, 'Delete forever')
    await confirm('Delete forever')
    await expect(heading(page, 'Trash')).toBeVisible()
    await expect(rows(page)).toHaveCount(1)

    await button(page, 'Empty Trash').click()
    await expect(asked('Empty Trash')).toContainText(
        'Delete all messages in Trash forever? There is 1 message now.'
    )
    await confirm('Empty Trash')
    await expect(rows(page)).toHaveCount(0)
    await expect(button(page, 'Empty Trash')).toHaveCount(0)

    await showFolder(page, 'Spam')
    await button(page, 'Empty Spam').click()
    await confirm('Empty Spam')
    await expect(rows(page)).toHaveCount(0)

    await showFolder(page, 'Inbox')
    await expect(row(page, 'Stays here')).toBeVisible()
})

test('a delete that fails after a sign-out says nothing to the next person', async ({
    page,
    newMember,
    server,
}) => {
    const first = await withMailbox(server, await newMember())
    const second = await withMailbox(server, await newMember())
    await mail(server, first.address, 'Held')
    await change(server, first, 'Held', { folder: 'trash' })
    let release = () => {}
    const held = new Promise<void>(done => {
        release = done
    })
    let isAsked = false
    await page.route('**/api/mailproto/messages/*', async route => {
        if (route.request().method() !== 'DELETE') return route.continue()
        isAsked = true
        await held
        await route.fulfill({ status: 500 })
    })
    await openMail(page, first)
    await showFolder(page, 'Trash')
    await box(page, 'Held').click()
    await act(page, 'Delete forever')
    await page
        .getByRole('dialog', { name: 'Delete forever', exact: true })
        .getByRole('button', { name: 'Delete forever', exact: true })
        .click()
    await expect.poll(() => isAsked).toBe(true)

    await button(page, 'User menu').click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    release()
    await signInWith(page, second.email, second.password)
    await navigateToPackage(page, 'mail')
    await expect(heading(page, 'Inbox')).toBeVisible()
    await expect(toast(page, 'Not all messages were deleted')).toHaveCount(0)
})

test('delete forever takes only the message of a thread that is in Trash', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const first = `<first-of-pair-${person.id}@example.test>`
    const pair = fromOutside(person.address, 'Pair')
    await deliver(smtpPort(server), { ...pair, headers: { 'Message-ID': first } })
    await deliver(smtpPort(server), {
        ...pair,
        subject: 'Re: Pair',
        headers: { 'In-Reply-To': first, References: first },
    })
    // One of the two messages
    await change(server, person, 'Pair', { folder: 'trash' })
    await openMail(page, person)

    await showFolder(page, 'Trash')
    await page.getByRole('checkbox', { name: /^Select / }).click()
    await act(page, 'Delete forever')
    const asked = page.getByRole('dialog', { name: 'Delete forever', exact: true })
    await expect(asked).toContainText('Delete 1 message forever?')
    await asked.getByRole('button', { name: 'Delete forever', exact: true }).click()
    await expect(rows(page)).toHaveCount(0)

    await showFolder(page, 'Inbox')
    await expect(rows(page)).toHaveCount(1)
})

test('a message that another member moves after the question is not deleted', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const other = await withMailbox(server, await newMember())
    const name = `Pair ${person.id.slice(-6)}`
    const local = `pair-${person.id.slice(-6).toLowerCase()}`
    const members = [{ user: person.id }, { user: other.id }]
    const mailbox = await makeSharedMailbox(server, name, members, 'member')
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    await insertRows(server, 'mailproto/addresses', [
        { local_part: local, domain: domain.id, mailbox },
    ])
    for (const subject of ['Saved', 'Doomed']) {
        await mail(server, `${local}@example.test`, subject)
        await change(server, person, subject, { folder: 'trash' })
    }
    await openMail(page, person, 'All Inboxes')
    await openBox(page, name)
    await folder(page, name, 'Trash').click()
    await expect(rows(page)).toHaveCount(2)
    await box(page, 'Saved').click()
    await box(page, 'Doomed').click()
    await act(page, 'Delete forever')
    const asked = page.getByRole('dialog', { name: 'Delete forever', exact: true })
    await expect(asked).toContainText('Delete 2 messages forever?')

    await change(server, other, 'Saved', { folder: 'inbox' })
    await asked.getByRole('button', { name: 'Delete forever', exact: true }).click()

    await expect(toast(page, '1 message was not deleted, because it moved.')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)
    await folder(page, name, 'Inbox').click()
    await expect(row(page, 'Saved')).toBeVisible()
})

test('a thread that left the folder of its address still has its actions', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await withMails(page, server, person, ['Filed'])
    await box(page, 'Filed').click()
    await act(page, 'Archive')
    await expect(row(page, 'Filed')).toHaveCount(0)

    await showFolder(page, 'Archive')
    await row(page, 'Filed').click()
    await expect(heading(page, 'Filed')).toBeVisible()
    const address = new URL(page.url())
    address.searchParams.set('in', 'inbox')
    // full load: an address kept from before the move, such as of a page that was open, names the old folder
    await page.goto(address.href)
    await expect(heading(page, 'Filed')).toBeVisible()

    await expect(toolbar(page).getByRole('button', { name: 'Move to inbox' })).toBeVisible()
    await act(page, 'Move to trash')
    await showFolder(page, 'Trash')
    await expect(row(page, 'Filed')).toBeVisible()
})

test('an action on the open thread goes back to the list', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await withMails(page, server, person, ['Keep', 'Spam it', 'Bin it', 'File it', 'Later'])

    for (const [subject, name] of [
        ['File it', 'Archive'],
        ['Bin it', 'Move to trash'],
        ['Spam it', 'Report spam'],
    ] as const) {
        await row(page, subject).click()
        await expect(heading(page, subject)).toBeVisible()
        await act(page, name)
        await expect(heading(page, 'Inbox')).toBeVisible()
        await expect(row(page, subject)).toHaveCount(0)
    }

    await row(page, 'Later').click()
    await act(page, 'Add star')
    await expect(toolbar(page).getByRole('button', { name: 'Remove star' })).toBeVisible()
    await act(page, 'Mark as unread')
    await expect(heading(page, 'Inbox')).toBeVisible()
    await expect(folder(page, 'Personal', 'Inbox')).toHaveAccessibleName('Inbox 2')

    await showFolder(page, 'Archive')
    await row(page, 'File it').click()
    await act(page, 'Move to inbox')
    await expect(heading(page, 'Archive')).toBeVisible()
    await expect(row(page, 'File it')).toHaveCount(0)
})

test('the view Sent offers no Archive, by button or key', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await mail(server, person.address, 'Gone out')
    await change(server, person, 'Gone out', { folder: 'sent', seen: true })
    await openMail(page, person)
    await showFolder(page, 'Sent')

    await box(page, 'Gone out').click()
    await expect(toolbar(page).getByRole('button', { name: 'Move to trash' })).toBeVisible()
    await expect(toolbar(page).getByRole('button', { name: 'Archive' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.keyboard.press('j')
    await page.keyboard.press('e')
    await row(page, 'Gone out').click()
    await expect(heading(page, 'Gone out')).toBeVisible()
    await expect(toolbar(page).getByRole('button', { name: 'Move to trash' })).toBeVisible()
    await expect(toolbar(page).getByRole('button', { name: 'Archive' })).toHaveCount(0)
    await page.keyboard.press('e')
    // The key does nothing: the next key still acts on this thread
    await act(page, 'Add star')
    await expect(toolbar(page).getByRole('button', { name: 'Remove star' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(row(page, 'Gone out')).toBeVisible()
})

// No screen of the list or of a thread has a field. The matcher of core runs no key of these while one has the focus
test('the keys move, select, open and change', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    await mail(server, person.address, 'Third')
    await mail(server, person.address, 'Second')
    await mail(server, person.address, 'First')
    await openMail(page, person)
    await expect(rows(page)).toHaveCount(3)
    const focused = rows(page).locator('[aria-current="true"]')

    await page.keyboard.press('j')
    await expect(focused).toHaveAccessibleName(/first/i)
    await page.keyboard.press('j')
    await expect(focused).toHaveAccessibleName(/second/i)
    await page.keyboard.press('k')
    await expect(focused).toHaveAccessibleName(/first/i)

    await page.keyboard.press('x')
    await expect(box(page, 'First')).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(box(page, 'First')).not.toBeChecked()

    await page.keyboard.press('s')
    await expect(row(page, 'First').getByRole('img', { name: 'Starred' })).toBeVisible()
    await page.keyboard.press('e')
    await expect(row(page, 'First')).toHaveCount(0)
    // The next row takes the focus
    await expect(focused).toHaveAccessibleName(/second/i)
    await page.keyboard.press('Shift+#')
    await expect(row(page, 'Second')).toHaveCount(0)

    await page.keyboard.press('Enter')
    await expect(heading(page, 'Third')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(heading(page, 'Inbox')).toBeVisible()
    await page.keyboard.press('o')
    await expect(heading(page, 'Third')).toBeVisible()
    await page.keyboard.press('u')
    await expect(heading(page, 'Inbox')).toBeVisible()
    await expect(folder(page, 'Personal', 'Inbox')).toHaveAccessibleName('Inbox 1')
})

test('a refused write shows a message, and the row stays', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    // Answers each write in place of the server
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.t !== 'write') return upstream.send(message)
            const answer = { t: 'error', id: frame.id, code: 'forbidden', message: 'no' }
            socket.send(JSON.stringify(answer))
        })
    })
    await withMails(page, server, person, ['Stays'])
    await box(page, 'Stays').click()
    await act(page, 'Archive')
    await expect(toast(page, 'Your mail did not change. Try again.')).toBeVisible()
    await expect(row(page, 'Stays')).toBeVisible()
})

test('two members see one state, and a reader sees no action', async ({
    page,
    browser,
    newMember,
    server,
}) => {
    const writer = await withMailbox(server, await newMember())
    const reader = await withMailbox(server, await newMember())
    const name = `Team ${writer.id.slice(-6)}`
    const local = `team-${writer.id.slice(-6).toLowerCase()}`
    const mailbox = await makeSharedMailbox(server, name, [{ user: writer.id }], 'member')
    await shareAddress(server, mailbox, local, reader.id)
    await mail(server, `${local}@example.test`, 'Ours')

    const other = await browser.newContext()
    const theirs = await other.newPage()
    await openMail(theirs, reader, 'All Inboxes')
    await expect(row(theirs, 'Ours')).toBeVisible()
    await expect(theirs.getByRole('checkbox')).toHaveCount(0)
    await theirs.keyboard.press('j')
    await theirs.keyboard.press('e')
    await theirs.keyboard.press('x')
    await expect(theirs.getByRole('checkbox')).toHaveCount(0)
    await row(theirs, 'Ours').click()
    await expect(heading(theirs, 'Ours')).toBeVisible()
    await expect(toolbar(theirs)).toHaveCount(0)
    await button(theirs, 'Back').click()

    await openMail(page, writer, 'All Inboxes')
    await box(page, 'Ours').click()
    await act(page, 'Archive')
    await expect(row(page, 'Ours')).toHaveCount(0)
    await expect(row(theirs, 'Ours')).toHaveCount(0)
    await other.close()
})

test('a person with the level readonly sees no action', async ({ page, newMember, server }) => {
    const person = await withMailbox(server, await newMember())
    for (const subject of ['Look', 'Binned']) await mail(server, person.address, subject)
    await change(server, person, 'Binned', { folder: 'trash' })
    await setPackageAccess(server, person.id, 'mail', 'readonly')
    await openMail(page, person)
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await row(page, 'Look').click()
    await expect(heading(page, 'Look')).toBeVisible()
    await expect(toolbar(page)).toHaveCount(0)
    // The server does not refuse a delete for good of this level, so no screen offers it
    await button(page, 'Back').click()
    await showFolder(page, 'Trash')
    await expect(row(page, 'Binned')).toBeVisible()
    await expect(button(page, 'Empty Trash')).toHaveCount(0)
    await expect(page.getByRole('checkbox')).toHaveCount(0)
})

/** Holds each read of the member rows of `mailbox` until `release`, as a slow server does. */
async function holdMembersOf(page: Page, mailbox: string) {
    let hasAsked = () => {}
    const asked = new Promise<void>(resolve => {
        hasAsked = resolve
    })
    let isHeld = true
    const held: (() => void)[] = []
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            const frame = String(message)
            const isOfBox = frame.includes('mailproto/members') && frame.includes(mailbox)
            if (!isHeld || !isOfBox) return upstream.send(message)
            held.push(() => upstream.send(message))
            hasAsked()
        })
    })
    const release = () => {
        isHeld = false
        for (const send of held.splice(0)) send()
    }
    return { asked, release }
}

test('the actions stay while the rights of a new mailbox load, then follow the answer', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    const tag = person.id.slice(-6).toLowerCase()
    // Only an owner of a mailbox changes a role, so the seeded owner is one
    const manager = (await ownerOf(server)).user?.id ?? ''
    const first = await makeSharedMailbox(server, `First ${tag}`, [{ user: manager }])
    await insertRows(server, 'mailproto/members', [
        { mailbox: first, user: person.id, role: 'member' },
    ])
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    const added = newUserId()
    const name = `Second ${tag}`
    await insertRows(server, 'mailproto/mailboxes', [{ id: added, kind: 'shared', name }])
    await insertRows(server, 'mailproto/addresses', [
        { local_part: `held-${tag}`, domain: domain.id, mailbox: first },
        { local_part: `new-${tag}`, domain: domain.id, mailbox: added },
    ])
    await mail(server, `held-${tag}@example.test`, 'Held')
    await mail(server, `new-${tag}@example.test`, 'New')
    const reads = await holdMembersOf(page, added)
    await openMail(page, person, 'All Inboxes')
    await expect(box(page, 'Held')).toBeVisible()
    // The only row of the person up to here
    const own = await findRow(server, 'mailproto/members', 'user', person.id)

    await insertRows(server, 'mailproto/members', [
        { mailbox: added, user: person.id, role: 'owner' },
    ])
    await reads.asked
    await expect(section(page, name)).toBeVisible()
    await expect(row(page, 'New')).toBeVisible()
    await expect(box(page, 'Held')).toBeVisible()

    // The answer also takes a right away: the person only reads the first mailbox now
    await updateRow(server, 'mailproto/members', own.id, { role: 'reader' })
    reads.release()

    await expect(box(page, 'New')).toBeVisible()
    await expect(box(page, 'Held')).toHaveCount(0)
})

test('on a phone, a long press selects, and the actions are in a sheet', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withMailbox(server, await newMember())
    await withMails(page, server, person, ['One', 'Two'])
    await page.setViewportSize(PHONE)
    await expect(page.getByRole('checkbox')).toHaveCount(0)

    await row(page, 'One').click({ delay: 700 })
    await expect(box(page, 'One')).toBeChecked()
    // With a selection, a press selects and does not open
    await row(page, 'Two').click()
    await expect(page.getByText('2 selected')).toBeVisible()
    await act(page, 'Move to trash')
    await expect(rows(page)).toHaveCount(0)
    await toast(page, 'Moved to trash').getByRole('button', { name: 'Undo' }).click()
    await expect(rows(page)).toHaveCount(2)
})
