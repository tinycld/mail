// The settings screen "Closed addresses", against a server with `mailproto` active
import {
    deleteUser,
    expect,
    expectTouchSize,
    loginAs,
    newUserId,
    openSettings,
    openSettingsItem,
    ownerOf,
    PHONE,
    settingsLink,
    type TestServer,
    test,
} from '@tinycld/core/e2e-helpers'
import { mail, withMailbox } from './mail-box'
import { E2E_SMTP_SERVER, startDns, stopDns } from './mail-dns'
import { findRow, insertRows, makeSharedMailbox, updateRow } from './mail-rows'

test.use(E2E_SMTP_SERVER)
test.beforeAll(startDns)
test.afterAll(stopDns)

type Page = Parameters<typeof loginAs>[0]

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const closed = (page: Page, email: string) => page.getByTestId(`closed-address-${email}`)
const notice = (page: Page, email: string) => page.getByTestId(`closed-for-${email}`)
const search = (page: Page) => page.getByRole('textbox', { name: 'Search closed addresses' })

async function openClosed(page: Page) {
    await openSettingsItem(page, 'Closed addresses', 'mail')
    await expect(page.getByTestId('closed-addresses')).toBeVisible()
}

/** A shared mailbox of the seeded owner with one closed address. The names are the test's own: the server is shared. */
async function closedInShared(server: TestServer, name: string, local: string, user: string) {
    const mailbox = await makeSharedMailbox(server, name, [{ user }])
    const domain = await findRow(server, 'mailproto/domains', 'name', 'example.test')
    await insertRows(server, 'mailproto/addresses', [
        { local_part: local, domain: domain.id, mailbox, closed: true },
    ])
    return mailbox
}

/** Holds each write of the app, so the server does not have it until `release`. */
async function holdWrites(page: Page) {
    const held: (() => void)[] = []
    let hasAsked = () => {}
    const asked = new Promise<void>(resolve => {
        hasAsked = resolve
    })
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            if (JSON.parse(String(message)).t !== 'write') return upstream.send(message)
            held.push(() => upstream.send(message))
            hasAsked()
        })
    })
    const release = () => {
        for (const send of held.splice(0)) send()
    }
    return { asked, release }
}

/** Invites a member who signs in as `local`, and gives the email. */
async function inviteWithName(server: TestServer, local: string) {
    const { admin } = await ownerOf(server)
    const email = `${local}@example.com`
    // raw write: setup that the spec does not test: an invite with a chosen email, which the form of core covers
    await admin.invite({ id: newUserId(), email, role: 'member' })
    return email
}

test('an admin finds closed addresses, opens one again and gives one to a person', async ({
    page,
    newMember,
    server,
}) => {
    const admin = await newMember('admin')
    const heir = await newMember()
    const leaver = await newMember()
    const { address: heirAddress } = await withMailbox(server, heir)
    const { address: left } = await withMailbox(server, leaver)
    const tag = admin.id.slice(-8).toLowerCase()
    const name = `Desk ${tag}`
    const desk = `desk-${tag}@example.test`
    await closedInShared(server, name, `desk-${tag}`, admin.id)
    await deleteUser(server, leaver.email)
    await expect(mail(server, left, 'Refused')).rejects.toThrow('550')

    await loginAs(page, admin.email, admin.password)
    await openClosed(page)
    await search(page).fill(`desk-${tag}`)
    await expect(closed(page, desk)).toContainText(`Was in the shared mailbox ${name}`)
    await expect(closed(page, left)).toHaveCount(0)

    await button(page, `Open ${desk} again`).click()
    const open = dialog(page, 'Open address again')
    await expect(open).toContainText(
        `New mail to ${desk} goes to the shared mailbox ${name}. The mail that came before stays in its mailbox.`
    )
    await open.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(closed(page, desk)).toHaveCount(0)
    await mail(server, desk, 'Open again')

    // The address of the removed person, also by the whole address
    await search(page).fill(left)
    await expect(closed(page, left)).toContainText(
        'Was in the mailbox of New User, who was removed'
    )
    await button(page, `Give ${left} to another mailbox`).click()
    const give = dialog(page, 'Give address to another mailbox')
    await give.getByRole('button', { name: 'Give', exact: true }).click()
    await expect(give).toContainText('Choose a mailbox')
    await give.getByRole('button', { name: /^Mailbox/ }).click()
    await page.getByRole('menuitem', { name: new RegExp(heir.email) }).click()
    await expect(give).toContainText(
        `New mail to ${left} goes to the mailbox of New User. The mail that came before stays in its mailbox.`
    )
    await give.getByRole('button', { name: 'Give', exact: true }).click()
    await expect(give).toHaveCount(0)
    await expect(closed(page, left)).toHaveCount(0)
    await expect(page.getByText('No closed address starts with that.')).toBeVisible()
    await mail(server, left, 'To the heir')
    await mail(server, heirAddress, 'Still there')
})

test('a person whose email name is closed shows to an admin, who can give it to them', async ({
    page,
    newMember,
    server,
}) => {
    const admin = await newMember('admin')
    const tag = admin.id.slice(-8).toLowerCase()
    const name = `Old ${tag}`
    const address = `kim-${tag}@example.test`
    await closedInShared(server, name, `kim-${tag}`, admin.id)
    // The email name of this person is the closed one, so the server gave them another
    const email = await inviteWithName(server, `kim-${tag}`)
    const writes = await holdWrites(page)

    await loginAs(page, admin.email, admin.password)
    await openSettingsItem(page, 'Shared mailboxes', 'mail')
    await expect(notice(page, address)).toContainText(
        `${email} did not get ${address}: this address is closed.`
    )
    await button(page, `Give ${address} to ${email}`).click()
    const confirm = dialog(page, 'Give address')
    await expect(confirm).toContainText(`New mail to ${address} goes to the mailbox of`)
    await confirm.getByRole('button', { name: 'Give', exact: true }).click()

    // The card goes at once, and the dialog stays until the server has the address
    await writes.asked
    await expect(notice(page, address)).toHaveCount(0)
    await expect(confirm).toBeVisible()
    writes.release()
    await expect(confirm).toHaveCount(0)
    await mail(server, address, 'To Kim')
})

test('on a phone, the closed addresses are cards with buttons to touch', async ({
    page,
    newMember,
    server,
}) => {
    const admin = await newMember('admin')
    const tag = admin.id.slice(-8).toLowerCase()
    const address = `phone-${tag}@example.test`
    await closedInShared(server, `Phone ${tag}`, `phone-${tag}`, admin.id)
    const { id } = await findRow(server, 'mailproto/addresses', 'local_part', `phone-${tag}`)
    await page.setViewportSize(PHONE)
    await loginAs(page, admin.email, admin.password)
    await openClosed(page)
    await search(page).fill(`phone-${tag}`)

    const open = button(page, `Open ${address} again`)
    await expect(open).toBeVisible()
    await expectTouchSize(open)
    await expectTouchSize(button(page, `Give ${address} to another mailbox`))
    const card = await closed(page, address).boundingBox()
    expect((card?.x ?? 0) + (card?.width ?? 0)).toBeLessThanOrEqual(PHONE.width)

    // Another admin opens the address while the question is on the screen
    await open.click()
    await expect(dialog(page, 'Open address again')).toBeVisible()
    await updateRow(server, 'mailproto/addresses', id, { closed: false })
    await expect(dialog(page, 'Open address again')).toHaveCount(0)
    await expect(closed(page, address)).toHaveCount(0)
})

test('a member has no screen of the closed addresses', async ({ page, newMember }) => {
    const member = await newMember()
    await loginAs(page, member.email, member.password)
    await openSettings(page)
    await expect(settingsLink(page, 'Shared mailboxes', 'mail')).toBeVisible()
    await expect(settingsLink(page, 'Closed addresses', 'mail')).toHaveCount(0)
})
