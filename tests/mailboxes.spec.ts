// The settings screens "Shared mailboxes" and "My email", against a server with `mailproto` active
import {
    expect,
    expectTouchSize,
    login,
    loginAs,
    navigateToPackage,
    newUserId,
    openSettings,
    openSettingsItem,
    PHONE,
    setPackageAccess,
    settingsLink,
    test,
} from '@tinycld/core/e2e-helpers'
import { mail, profileOf, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { heading, section } from './mail-page'
import { findRow, insertRows, makeSharedMailbox } from './mail-rows'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof login>[0]

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })
const text = (page: Page, value: string) => page.getByText(value, { exact: true })
const row = (page: Page, name: string) => page.getByTestId(`mailbox-row-${name}`)
const member = (page: Page, name: string) => page.getByTestId(`mailbox-member-${name}`)
const address = (page: Page, value: string) => page.getByTestId(`mailbox-address-${value}`)

async function openMailboxes(page: Page) {
    await openSettingsItem(page, 'Shared mailboxes', 'mail')
    await expect(page.getByTestId('shared-mailboxes')).toBeVisible()
}

/** Picks a choice of a select. The trigger has the label of the field as its name. */
async function pick(page: Page, label: string, choice: string | RegExp) {
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).click()
    await page.getByRole('menuitem', { name: choice }).click()
}

async function fillNewMailbox(page: Page, name: string, local: string) {
    await button(page, 'New shared mailbox').click()
    await expect(field(page, 'Name')).toBeFocused()
    await field(page, 'Name').fill(name)
    await field(page, 'Address before the @').fill(local)
}

async function addRow(page: Page, index: number, choice: string | RegExp, role: string) {
    await button(page, 'Add a person or a group').click()
    await pick(page, `Member ${index}`, choice)
    await pick(page, `Role of member ${index}`, role)
}

async function makeMailbox(page: Page, name: string, local: string) {
    await fillNewMailbox(page, name, local)
    await button(page, 'Create').click()
    await expect(row(page, name)).toBeVisible()
}

test('an admin makes a mailbox, and its owner takes care of it', async ({
    page,
    newMember,
    browser,
}) => {
    const admin = await newMember('admin')
    const owner = await newMember()
    const reader = await newMember()
    await loginAs(page, admin.email, admin.password)

    await openSettingsItem(page, 'Groups')
    await button(page, 'New group').click()
    await field(page, 'Name').fill('Night crew')
    await button(page, 'Save').click()
    await expect(dialog(page, 'Night crew')).toBeVisible()
    await page.keyboard.press('Escape')

    await openMailboxes(page)
    await fillNewMailbox(page, 'Sales', 'sales')
    await expect(text(page, 'You become an owner of this mailbox.')).toBeVisible()
    await addRow(page, 1, new RegExp(owner.email), 'Owner')
    await addRow(page, 2, new RegExp(reader.email), 'Reader')
    await addRow(page, 3, 'Group: Night crew', 'Member')
    await button(page, 'Create').click()
    await expect(row(page, 'Sales')).toContainText('sales@example.test')
    await expect(row(page, 'Sales')).toContainText('4 members')

    // The same address again
    await fillNewMailbox(page, 'Sales two', 'sales')
    await button(page, 'Create').click()
    await expect(text(page, 'sales@example.test exists already')).toBeVisible()
    await button(page, 'Cancel').click()
    await expect(row(page, 'Sales two')).toHaveCount(0)

    await row(page, 'Sales').click()
    const drawer = dialog(page, 'Sales')
    await expect(member(page, reader.email)).toContainText('Reader')
    await expect(member(page, 'Night crew')).toContainText('Member')
    await expect(address(page, 'sales@example.test')).toBeVisible()

    // The owner, who is no admin
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, owner.email, owner.password)
    await openMailboxes(other)
    await expect(button(other, 'New shared mailbox')).toHaveCount(0)
    await row(other, 'Sales').click()
    await expect(button(other, 'Rename')).toHaveCount(0)
    await expect(button(other, 'Delete mailbox')).toHaveCount(0)
    // G219: a person who is no admin cannot remove the own row
    await expect(
        text(other, 'To leave this mailbox, ask another owner to remove you.')
    ).toBeVisible()
    // The rules refuse each change of the one row that makes this person an owner
    await expect(member(other, owner.email)).toContainText('Owner')
    await expect(other.getByRole('button', { name: `Role of ${owner.email}` })).toHaveCount(0)
    await expect(button(other, `Remove ${owner.email}`)).toHaveCount(0)

    await button(other, 'Add address').click()
    await field(other, 'Address before the @').fill('postmaster')
    await button(other, 'Add').click()
    await expect(text(other, 'Only an admin can make this address')).toBeVisible()
    await field(other, 'Address before the @').fill('sales')
    await button(other, 'Add').click()
    await expect(text(other, 'sales@example.test exists already')).toBeVisible()
    await field(other, 'Address before the @').fill('orders')
    await button(other, 'Add').click()
    await expect(address(other, 'orders@example.test')).toBeVisible()
    await button(other, 'Remove orders@example.test').click()
    await dialog(other, 'Remove address')
        .getByRole('button', { name: 'Remove', exact: true })
        .click()
    await expect(address(other, 'orders@example.test')).toHaveCount(0)

    await pick(other, `Role of ${admin.email}`, 'Member')
    await expect(member(other, admin.email)).toContainText('Member')

    await button(other, `Remove ${reader.email}`).click()
    await dialog(other, 'Remove member')
        .getByRole('button', { name: 'Remove', exact: true })
        .click()
    await expect(member(other, reader.email)).toHaveCount(0)

    await button(other, 'Add member').click()
    await pick(other, 'Person or group', new RegExp(reader.email))
    await button(other, 'Add').click()
    await expect(member(other, reader.email)).toContainText('Member')
    await context.close()

    // The admin is a member now, and leaves. The owner of the screen is the other person
    await expect(member(page, admin.email)).toContainText('Member')
    await drawer.getByRole('button', { name: 'Leave mailbox', exact: true }).click()
    await dialog(page, 'Leave mailbox').getByRole('button', { name: 'Leave', exact: true }).click()
    // The admin still sees the mailbox, and is no member of it
    await expect(member(page, admin.email)).toHaveCount(0)
    await expect(drawer.getByRole('button', { name: 'Leave mailbox' })).toHaveCount(0)
    await expect(row(page, 'Sales')).toContainText('3 members')
})

test('an admin renames and deletes a mailbox', async ({ page, newMember }) => {
    const admin = await newMember('admin')
    await loginAs(page, admin.email, admin.password)
    await openMailboxes(page)
    await makeMailbox(page, 'Temporary', 'temporary')

    await row(page, 'Temporary').click()
    await button(page, 'Rename').click()
    await field(page, 'Name').fill('Passing')
    await button(page, 'Save').click()
    await expect(dialog(page, 'Passing')).toBeVisible()

    // The one owner
    await pick(page, `Role of ${admin.email}`, 'Member')
    await expect(
        text(
            page,
            'Not changed. A mailbox must always have an owner. Make another person or group an owner first.'
        )
    ).toBeVisible()
    await expect(member(page, admin.email)).toContainText('Owner')

    await button(page, 'Delete mailbox').click()
    const confirm = dialog(page, 'Delete mailbox')
    await expect(confirm).toContainText('All mail of this mailbox is deleted for good')
    await expect(confirm).toContainText('goes on in the background')
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(confirm).toContainText('Type Passing to confirm')
    await field(page, 'Type Passing to confirm').fill('Passing')
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(confirm).toHaveCount(0)
    await expect(row(page, 'Passing')).toHaveCount(0)

    // The address is free at once
    await makeMailbox(page, 'Next', 'temporary')
})

test('a removed address that has mail goes, and comes back in this or another mailbox', async ({
    page,
    newMember,
    server,
}) => {
    const admin = await newMember('admin')
    await loginAs(page, admin.email, admin.password)
    await openMailboxes(page)
    await makeMailbox(page, 'Front', 'front')
    await makeMailbox(page, 'Back', 'back')
    await row(page, 'Front').click()
    const add = async (local: string) => {
        await button(page, 'Add address').click()
        await field(page, 'Address before the @').fill(local)
        await button(page, 'Add').click()
        // The dialog closes when the server has the address. The row shows before that, and a mail would be too early
        await expect(dialog(page, 'Add address')).toHaveCount(0)
    }
    const removeIt = async (value: string) => {
        await button(page, `Remove ${value}`).click()
        await dialog(page, 'Remove address')
            .getByRole('button', { name: 'Remove', exact: true })
            .click()
        await expect(address(page, value)).toHaveCount(0)
        // The row goes before the dialog does, and an Escape would then go to the dialog
        await expect(dialog(page, 'Remove address')).toHaveCount(0)
    }
    await add('visitors')
    await expect(address(page, 'visitors@example.test')).toBeVisible()
    await mail(server, 'visitors@example.test', 'Kept')

    await removeIt('visitors@example.test')
    await expect(mail(server, 'visitors@example.test', 'Refused')).rejects.toThrow('550')

    await add('visitors')
    await expect(address(page, 'visitors@example.test')).toBeVisible()
    await mail(server, 'visitors@example.test', 'Taken again')

    await removeIt('visitors@example.test')
    await page.keyboard.press('Escape')
    await expect(dialog(page, 'Front')).toHaveCount(0)
    await expect(row(page, 'Front')).not.toContainText('visitors@example.test')
    await row(page, 'Back').click()
    await add('visitors')
    await expect(address(page, 'visitors@example.test')).toBeVisible()
    await mail(server, 'visitors@example.test', 'To the back')

    // A new mailbox takes a removed address too
    await removeIt('visitors@example.test')
    await page.keyboard.press('Escape')
    await expect(dialog(page, 'Back')).toHaveCount(0)
    await makeMailbox(page, 'Side', 'visitors')
    await mail(server, 'visitors@example.test', 'To the side')
})

test('a save of an address with no answer of the server ends with an error', async ({
    page,
    newMember,
}) => {
    let hasAsked = () => {}
    const asked = new Promise<void>(resolve => {
        hasAsked = resolve
    })
    // The read of the removed addresses gets no answer, as with no network
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            const frame = String(message)
            if (JSON.parse(frame).t !== 'sub' || !frame.includes('"closed"')) {
                return upstream.send(message)
            }
            hasAsked()
        })
    })
    await page.clock.install()
    const admin = await newMember('admin')
    await loginAs(page, admin.email, admin.password)
    await openMailboxes(page)
    await fillNewMailbox(page, 'Silent', 'silent')
    await button(page, 'Create').click()

    await asked
    await page.clock.fastForward(15_000)
    await expect(text(page, 'The server did not answer. Try again.')).toBeVisible()
    await expect(button(page, 'Create')).toBeEnabled()
})

/** Holds each frame of the app that names `id`, so the read that has it gets no answer until `release`. */
async function holdReadsOf(page: Page, id: string) {
    const held: (() => void)[] = []
    let isOpen = false
    let hasAsked = () => {}
    const asked = new Promise<void>(resolve => {
        hasAsked = resolve
    })
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            if (isOpen || !String(message).includes(id)) return upstream.send(message)
            held.push(() => upstream.send(message))
            hasAsked()
        })
    })
    const release = () => {
        isOpen = true
        for (const send of held.splice(0)) send()
    }
    return { asked, release }
}

test('a mailbox of another admin leaves the drawer and its half-written text', async ({
    page,
    newMember,
    server,
}) => {
    const added = newUserId()
    const reads = await holdReadsOf(page, added)
    const admin = await newMember('admin')
    await loginAs(page, admin.email, admin.password)
    await openMailboxes(page)
    const name = `Steady ${admin.id.slice(-6)}`
    await makeMailbox(page, name, `steady-${admin.id.slice(-6).toLowerCase()}`)
    await row(page, name).click()
    await button(page, 'Add address').click()
    await field(page, 'Address before the @').fill('half')

    const other = `Newcomer ${admin.id.slice(-6)}`
    await insertRows(server, 'mailproto/mailboxes', [{ id: added, kind: 'shared', name: other }])
    await reads.asked

    await expect(row(page, name)).toHaveCount(1)
    await expect(field(page, 'Address before the @')).toHaveValue('half')
    await expect(row(page, other)).toHaveCount(0)

    reads.release()
    await expect(row(page, other)).toHaveCount(1)
    await expect(field(page, 'Address before the @')).toHaveValue('half')
})

test('a new group of a person leaves their mailboxes in the sidebar', async ({
    page,
    newMember,
    server,
}) => {
    const group = newUserId()
    const reads = await holdReadsOf(page, group)
    const person = await newMember()
    const { address } = await withMailbox(server, person)
    await mail(server, address, 'Stays open')
    const name = `Kept ${person.id.slice(-6)}`
    await makeSharedMailbox(server, name, [{ user: person.id }], 'member')
    const added = `Joined ${person.id.slice(-6)}`
    await insertRows(server, 'user_groups', [{ id: group, name: added }])
    await makeSharedMailbox(server, added, [{ group_id: group }], 'member')
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail', { waitFor: heading(page, 'All Inboxes') })
    await expect(section(page, name)).toBeVisible()

    await insertRows(server, 'group_members', [{ group_id: group, user: person.id }])
    await reads.asked

    await expect(section(page, name)).toBeVisible()
    await expect(section(page, added)).toHaveCount(0)
    await expect(heading(page, 'All Inboxes')).toBeVisible()
    await expect(page.getByText('Stays open')).toBeVisible()

    reads.release()
    await expect(section(page, added)).toBeVisible()
    await expect(section(page, name)).toBeVisible()
})

test('an admin removes an owner, and leaves as an owner', async ({ page, newMember }) => {
    const admin = await newMember('admin')
    const owner = await newMember()
    await loginAs(page, admin.email, admin.password)
    await openMailboxes(page)
    await fillNewMailbox(page, 'Desk', 'desk')
    await addRow(page, 1, new RegExp(owner.email), 'Owner')
    await button(page, 'Create').click()
    await row(page, 'Desk').click()

    await button(page, `Remove ${owner.email}`).click()
    await dialog(page, 'Remove member').getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(member(page, owner.email)).toHaveCount(0)

    await button(page, 'Add member').click()
    await pick(page, 'Person or group', new RegExp(owner.email))
    // The drawer below has a "Role of …" of each member
    await dialog(page, 'Add member').getByRole('button', { name: /^Role/ }).click()
    await page.getByRole('menuitem', { name: 'Owner' }).click()
    await button(page, 'Add').click()
    await expect(member(page, owner.email)).toContainText('Owner')

    await button(page, 'Leave mailbox').click()
    await dialog(page, 'Leave mailbox').getByRole('button', { name: 'Leave', exact: true }).click()
    await expect(member(page, admin.email)).toHaveCount(0)
    await expect(button(page, 'Leave mailbox')).toHaveCount(0)
    await expect(row(page, 'Desk')).toContainText('1 member')
})

test('an owner through a group sees where the access comes from', async ({
    page,
    newMember,
    server,
}) => {
    const lead = await newMember()
    const name = 'Early crew'
    const [group = ''] = await insertRows(server, 'user_groups', [{ name }])
    await insertRows(server, 'group_members', [{ group_id: group, user: lead.id }])
    await makeSharedMailbox(server, 'Gate', [{ group_id: group }])

    await loginAs(page, lead.email, lead.password)
    await openMailboxes(page)
    await row(page, 'Gate').click()
    await expect(
        text(page, 'Your access comes from the group Early crew. An owner can remove the group.')
    ).toBeVisible()
    await expect(text(page, 'To leave this mailbox, ask another owner to remove you.')).toHaveCount(
        0
    )
    await expect(member(page, name)).toContainText('Owner')
    await expect(page.getByRole('button', { name: `Role of ${name}` })).toHaveCount(0)
    await expect(button(page, `Remove ${name}`)).toHaveCount(0)
})

// The server takes 100 values in a list, so the app asks for the member rows of the groups in parts
test('a person in more than 100 groups sees the mailbox of each', async ({
    page,
    newMember,
    server,
}) => {
    const person = await newMember()
    // A mailbox for each group: whatever the order of the groups is, a cut loses one
    const stem = `Crew ${person.id.slice(-6)}`
    const names = Array.from({ length: 101 }, (_, at) => `${stem} ${at}`)
    const groups = await insertRows(
        server,
        'user_groups',
        names.map(name => ({ name }))
    )
    await insertRows(
        server,
        'group_members',
        groups.map(group_id => ({ group_id, user: person.id }))
    )
    const mailboxes = await insertRows(
        server,
        'mailproto/mailboxes',
        names.map(name => ({ kind: 'shared', name }))
    )
    await insertRows(
        server,
        'mailproto/members',
        mailboxes.map((mailbox, at) => ({ mailbox, role: 'member', group_id: groups[at] }))
    )

    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail', { waitFor: heading(page, 'All Inboxes') })

    await expect(page.getByRole('group', { name: new RegExp(`^${stem} `) })).toHaveCount(101)
    await openMailboxes(page)
    await expect(row(page, `${stem} 100`)).toContainText('1 member')
})

test('an admin who leaves a shared mailbox loses it from Mail at once, and keeps it in the settings', async ({
    page,
    newMember,
    server,
}) => {
    const admin = await newMember('admin')
    const owner = await newMember()
    await profileOf(server, admin)
    const name = `Loading dock ${admin.id.slice(-6)}`
    await makeSharedMailbox(server, name, [{ user: owner.id }, { user: admin.id }])

    await loginAs(page, admin.email, admin.password)
    await navigateToPackage(page, 'mail', { waitFor: heading(page, 'All Inboxes') })
    await expect(section(page, name)).toBeVisible()

    await openMailboxes(page)
    // After all rows of the other tests, so the screen must scroll to it
    await row(page, name).click()
    await button(page, 'Leave mailbox').click()
    await dialog(page, 'Leave mailbox').getByRole('button', { name: 'Leave', exact: true }).click()
    await expect(member(page, admin.email)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog(page, name)).toHaveCount(0)
    await expect(row(page, name)).toContainText('1 member')

    await navigateToPackage(page, 'mail', { waitFor: heading(page, 'Inbox') })
    await expect(section(page, name)).toHaveCount(0)
})

test('an owner through two groups is not told of one', async ({ page, newMember, server }) => {
    const lead = await newMember()
    const groups = await insertRows(server, 'user_groups', [
        { name: 'Day crew' },
        { name: 'Late crew' },
    ])
    await insertRows(
        server,
        'group_members',
        groups.map(group_id => ({ group_id, user: lead.id }))
    )
    await makeSharedMailbox(
        server,
        'Dock',
        groups.map(group_id => ({ group_id }))
    )

    await loginAs(page, lead.email, lead.password)
    await openMailboxes(page)
    await row(page, 'Dock').click()
    await expect(
        text(page, 'Your access comes from your groups. An owner can remove them.')
    ).toBeVisible()
})

test('an open dialog of a mailbox goes when the level becomes readonly', async ({
    page,
    newMember,
    server,
}) => {
    const person = await newMember()
    await makeSharedMailbox(server, 'Shut', [{ user: person.id }])
    await loginAs(page, person.email, person.password)
    await openMailboxes(page)
    await row(page, 'Shut').click()
    await button(page, 'Add address').click()
    await expect(dialog(page, 'Add address')).toBeVisible()

    await setPackageAccess(server, person.id, 'mail', 'readonly')
    await expect(dialog(page, 'Add address')).toHaveCount(0)
    await expect(dialog(page, 'Shut')).toBeVisible()
})

test('the dialog of "My email" goes when the level becomes readonly', async ({
    page,
    newMember,
    server,
}) => {
    const person = await newMember()
    await profileOf(server, person)
    await loginAs(page, person.email, person.password)
    await openSettingsItem(page, 'My email', 'mail')
    await page.getByRole('button', { name: /^Change the name for / }).click()
    await expect(dialog(page, 'Name for this address')).toBeVisible()

    await setPackageAccess(server, person.id, 'mail', 'readonly')
    await expect(dialog(page, 'Name for this address')).toHaveCount(0)
})

test('a mailbox with too many members is not deleted', async ({ page, newMember, server }) => {
    const admin = await newMember('admin')
    // Rows of one person, which the database takes: 501 persons would cost an account each
    const rows = Array.from({ length: 501 }, () => ({ user: admin.id }))
    await makeSharedMailbox(server, 'Crowd', rows)

    await loginAs(page, admin.email, admin.password)
    await openMailboxes(page)
    await row(page, 'Crowd').click()
    await button(page, 'Delete mailbox').click()
    await expect(dialog(page, 'Delete mailbox')).toContainText(
        'This mailbox has more than 500 members.'
    )
    await expect(page.getByRole('textbox', { name: /to confirm/ })).toHaveCount(0)
})

// The frame of core hides the app: this package has no code for the level
test('a person with the level none gets no screen of Mail', async ({ page, newMember, server }) => {
    const person = await newMember()
    await makeSharedMailbox(server, 'Gone', [{ user: person.id }])
    await profileOf(server, person)
    const denied = page.getByTestId('pkg-access-denied')
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail', { waitFor: heading(page, 'All Inboxes') })
    // `packageHref` of core loads only in the build of the app, so the address comes from the browser
    const mailPath = new URL(page.url()).pathname

    await setPackageAccess(server, person.id, 'mail', 'none')
    await expect(denied).toContainText('You do not have access to Mail.')
    await expect(heading(page, 'All Inboxes')).toHaveCount(0)
    await expect(page.getByTestId('nav-mail')).toHaveCount(0)

    // full load: an old link to a mail, which the person opens directly
    await page.goto(`${mailPath}/01NOTTHERE`)
    await expect(denied).toContainText('You do not have access to Mail.')

    await openSettings(page)
    await expect(settingsLink(page, 'Security')).toBeVisible()
    for (const name of ['My email', 'Shared mailboxes']) {
        await expect(settingsLink(page, name, 'mail')).toHaveCount(0)
    }
})

// The server refuses each write too: `server/access-level.test.ts`
test('a person with the level readonly gets no control that writes', async ({
    page,
    newMember,
    server,
}) => {
    const person = await newMember()
    await makeSharedMailbox(server, 'Quiet', [{ user: person.id }])
    await setPackageAccess(server, person.id, 'mail', 'readonly')
    await profileOf(server, person)

    await loginAs(page, person.email, person.password)
    await openMailboxes(page)
    await row(page, 'Quiet').click()
    await expect(member(page, person.email)).toContainText('Owner')
    for (const name of ['Add member', 'Add address', 'Rename', 'Delete mailbox', 'Leave mailbox']) {
        await expect(button(page, name)).toHaveCount(0)
    }
    await expect(page.getByRole('button', { name: /^(Role of|Remove) / })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await openSettingsItem(page, 'My email', 'mail')
    await expect(page.getByTestId(/^own-address-/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^(Change the name|Set )/ })).toHaveCount(0)
})

test('a person sets another address as the default', async ({ page, newMember, server }) => {
    const person = await newMember()
    const profile = await profileOf(server, person)
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    const second = `second.${person.id.toLowerCase()}`
    // With no choice, the oldest address is the default, by the order of the ids. Another spec of the worker can have
    // moved the clock of the server forward, so an id of this process can sort before the one of the first address. This
    // one has the last time of all ids
    const id = `7ZZZZZZZZZ${newUserId().slice(10)}`
    await insertRows(server, 'mailproto/addresses', [
        { id, local_part: second, domain: domain.id, mailbox: profile.inbox },
    ])

    await loginAs(page, person.email, person.password)
    await openSettingsItem(page, 'My email', 'mail')
    const added = page.getByTestId(`own-address-${second}@example.test`)
    await expect(added).not.toContainText('Default')
    await button(page, `Set ${second}@example.test as the default`).click()
    await expect(added).toContainText('Default')
    // The mark alone: the button "Set as default" of another row has the same word
    const marked = page.getByTestId(/^own-address-/).filter({ has: text(page, 'Default') })
    await expect(marked).toHaveCount(1)
})

test('a person sets the display name of the own address', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'My email', 'mail')
    const own = page.getByTestId(/^own-address-/)
    await expect(own.first()).toContainText('@example.test')
    await expect(own.first()).toContainText('Default')

    await page
        .getByRole('button', { name: /^Change the name for / })
        .first()
        .click()
    await field(page, 'Name on the mail that you send').fill('Front desk')
    await button(page, 'Save').click()
    await expect(own.first()).toContainText('Front desk')
    await expect(own.first()).toContainText('Default')
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('the list and the drawer of a mailbox', async ({ page, newMember }) => {
        const admin = await newMember('admin')
        await loginAs(page, admin.email, admin.password)
        await openMailboxes(page)
        await expectTouchSize(button(page, 'New shared mailbox'))
        await makeMailbox(page, 'Pocket', 'pocket')

        await expectTouchSize(row(page, 'Pocket'))
        await row(page, 'Pocket').click()
        await expect(address(page, 'pocket@example.test')).toBeVisible()
        await expectTouchSize(button(page, 'Add member'))
        await expectTouchSize(button(page, 'Add address'))
        await expectTouchSize(button(page, 'Rename'))
        await expectTouchSize(button(page, 'Delete mailbox'))
        await expectTouchSize(button(page, 'Leave mailbox'))
        await expectTouchSize(button(page, 'Remove pocket@example.test'))
        await expectTouchSize(page.getByRole('button', { name: `Role of ${admin.email}` }))
    })
})
