// Actions of more rows than one write takes (900): they run in parts. The messages are written into the database of the
// test server (see `mail-many.ts`), so no test here covers how they arrived
import {
    expect,
    type login,
    loginAs,
    navigateToPackage,
    PHONE,
    test,
} from '@tinycld/core/e2e-helpers'
import { type Person, withMailbox } from './mail-box'
import { E2E_DRAFTS_SERVER } from './mail-draft-rows'
import { type Conversation, insertConversations } from './mail-many'
import { folder, heading, row, rows } from './mail-page'
import { findRow } from './mail-rows'

test.use(E2E_DRAFTS_SERVER)

type Page = Parameters<typeof login>[0]
type Server = Parameters<typeof withMailbox>[0]
type NewMember = Parameters<typeof withMailbox>[1]

const three = (messages: number): Conversation[] =>
    ['First', 'Second', 'Third'].map(subject => ({ subject, messages }))

/** Two of these are over the bound of one write, so each is a part of its own. */
const HALF = 451

const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Message actions' })
const toast = (page: Page, text: string) => page.getByTestId('toast-card').filter({ hasText: text })
const box = (page: Page, subject: string) =>
    page.getByRole('checkbox', { name: new RegExp(`^Select ${subject}$`, 'i') })

async function withConversations(server: Server, member: NewMember, list: Conversation[]) {
    const person = await withMailbox(server, member)
    const address = await findRow(
        server,
        'mailproto/addresses',
        'local_part',
        person.address.replace(/@.*/, '')
    )
    insertConversations(String(address.mailbox), list)
    return person
}

async function openInbox(page: Page, person: Person, count: number) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
    await expect(rows(page)).toHaveCount(count)
}

async function selectAll(page: Page, first: string) {
    await box(page, first).click()
    await page.getByRole('checkbox', { name: 'Select all' }).click()
}

async function archive(page: Page) {
    const direct = toolbar(page).getByRole('button', { name: 'Archive', exact: true })
    const more = toolbar(page).getByRole('button', { name: /^More/ })
    await expect(direct.or(more).first()).toBeVisible()
    if (await direct.isVisible()) return direct.click()
    await more.click()
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click()
}

type Fate = 'pass' | 'hold' | 'refuse' | 'drop'

/** Decides what becomes of each write of the page, by its number from 1. A held write goes out at `release`. */
async function controlWrites(page: Page) {
    const held: (() => void)[] = []
    const control = {
        count: 0,
        fate: (_write: number): Fate => 'pass',
        release: () => {
            for (const send of held.splice(0)) send()
        },
    }
    await page.routeWebSocket('**/ws', socket => {
        const upstream = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.t !== 'write') return upstream.send(message)
            control.count += 1
            const fate = control.fate(control.count)
            if (fate === 'pass') return upstream.send(message)
            if (fate === 'hold') return void held.push(() => upstream.send(message))
            if (fate === 'drop') return void socket.close({ code: 1012 })
            const answer = { t: 'error', id: frame.id, code: 'forbidden', message: 'no' }
            socket.send(JSON.stringify(answer))
        })
    })
    return control
}

test('a large action runs in parts, shows its count, and can be undone', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withConversations(server, await newMember(), three(900))
    const writes = await controlWrites(page)
    await openInbox(page, person, 3)
    writes.fate = write => ([2, 3, 5, 6].includes(write) ? 'hold' : 'pass')

    await selectAll(page, 'First')
    await archive(page)
    await expect(toast(page, 'Moving 900 of 2,700')).toBeVisible()
    // The selection is still there: a key and a second press wait, and each says so
    const wait = toast(page, 'Wait until the running action ends.')
    await page.keyboard.press('e')
    await expect(wait).toHaveCount(1)
    await archive(page)
    await expect(wait).toHaveCount(2)
    // The person goes on, and the count stays
    await folder(page, 'Personal', 'Archive').click()
    await expect(heading(page, 'Archive')).toBeVisible()
    await expect(toast(page, 'Moving 900 of 2,700')).toBeVisible()
    await folder(page, 'Personal', 'Inbox').click()
    await expect(heading(page, 'Inbox')).toBeVisible()

    writes.release()
    await expect(toast(page, 'Moving 1,800 of 2,700')).toBeVisible()
    writes.release()
    await expect(toast(page, 'Archived')).toBeVisible()
    await expect(toast(page, 'Moving')).toHaveCount(0)
    await expect(rows(page)).toHaveCount(0)
    expect(writes.count).toBe(3)

    await toast(page, 'Archived').getByRole('button', { name: 'Undo' }).click()
    await expect(toast(page, 'Undoing 900 of 2,700')).toBeVisible()
    writes.release()
    await expect(toast(page, 'Undoing 1,800 of 2,700')).toBeVisible()
    writes.release()
    await expect(rows(page)).toHaveCount(3)
    await expect(toast(page, 'Undoing')).toHaveCount(0)
    expect(writes.count).toBe(6)
})

test('a failed part says the counts, tries the rest again, and undo takes back all', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withConversations(server, await newMember(), three(HALF))
    const writes = await controlWrites(page)
    await openInbox(page, person, 3)
    writes.fate = write => (write === 2 ? 'refuse' : 'pass')

    await selectAll(page, 'First')
    await archive(page)
    const stopped = toast(page, '451 of 1,353 messages changed. 902 did not change.')
    await expect(stopped).toBeVisible()
    await expect(rows(page)).toHaveCount(2)
    await expect(toast(page, 'Archived').getByRole('button', { name: 'Undo' })).toBeVisible()

    await stopped.getByRole('button', { name: 'Try again' }).click()
    await expect(rows(page)).toHaveCount(0)
    await expect(stopped).toHaveCount(0)
    // The first write, the refused one, and one for each of the two conversations of the rest
    await expect.poll(() => writes.count).toBe(4)

    // A part of the undo fails too, with the same texts
    writes.fate = write => (write === 6 ? 'refuse' : 'pass')
    await toast(page, 'Archived').getByRole('button', { name: 'Undo' }).click()
    await expect(stopped).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    await stopped.getByRole('button', { name: 'Try again' }).click()
    await expect(rows(page)).toHaveCount(3)
})

test('a lost connection stops the action after the part that was sent', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withConversations(server, await newMember(), three(HALF))
    const writes = await controlWrites(page)
    await openInbox(page, person, 3)
    writes.fate = write => (write === 2 ? 'drop' : 'pass')

    await selectAll(page, 'First')
    await archive(page)
    // The client sends the part of the closed socket again, and no later part
    await expect(toast(page, '902 of 1,353 messages changed. 451 did not change.')).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    expect(writes.count).toBe(3)
})

test('a reload in the middle keeps the written parts and writes no more', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withConversations(server, await newMember(), three(HALF))
    const writes = await controlWrites(page)
    await openInbox(page, person, 3)
    writes.fate = write => (write === 2 ? 'hold' : 'pass')

    await selectAll(page, 'First')
    await archive(page)
    await expect(toast(page, 'Moving 451 of 1,353')).toBeVisible()
    await page.reload()
    await expect(rows(page)).toHaveCount(2)
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
    // A write of the new page goes after each stored write, if there were one
    await box(page, 'Second').click()
    await toolbar(page).getByRole('button', { name: 'Add star' }).click()
    await expect(row(page, 'Second').getByRole('img', { name: 'Starred' })).toBeVisible()
    await expect(rows(page)).toHaveCount(2)
    expect(writes.count).toBe(3)
})

test('one conversation over the bound refuses the whole action before it writes', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withConversations(server, await newMember(), [
        { subject: 'Short', messages: 2 },
        { subject: 'Long', messages: 901 },
    ])
    const writes = await controlWrites(page)
    await openInbox(page, person, 2)

    await selectAll(page, 'Short')
    await archive(page)
    await expect(
        toast(
            page,
            'A selected conversation has more than 900 messages, which is too many to change.'
        )
    ).toBeVisible()
    await expect(rows(page)).toHaveCount(2)
    expect(writes.count).toBe(0)
})

test('a conversation of more than 10,000 messages gets the true text', async ({
    page,
    newMember,
    server,
}) => {
    const person = await withConversations(server, await newMember(), [
        { subject: 'Endless', messages: 10_001 },
    ])
    await openInbox(page, person, 1)

    await box(page, 'Endless').click()
    await archive(page)
    await expect(
        toast(page, 'This conversation has more than 900 messages, which is too many to change.')
    ).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
})

test('on a phone, a large action shows its count', async ({ page, newMember, server }) => {
    const person = await withConversations(server, await newMember(), [
        { subject: 'First', messages: HALF },
        { subject: 'Second', messages: HALF },
    ])
    const writes = await controlWrites(page)
    await openInbox(page, person, 2)
    await page.setViewportSize(PHONE)
    writes.fate = write => (write === 2 ? 'hold' : 'pass')

    await row(page, 'First').click({ delay: 700 })
    await row(page, 'Second').click()
    await archive(page)
    await expect(toast(page, 'Moving 451 of 902')).toBeVisible()
    writes.release()
    await expect(toast(page, 'Archived')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)
})
