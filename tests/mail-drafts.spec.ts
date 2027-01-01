// The list of drafts: many of them, large ones, and those of another member
import {
    expect,
    loginAs,
    type NewMember,
    navigateToPackage,
    renameElsewhere,
    test,
} from '@tinycld/core/e2e-helpers'
import { withMailbox } from './mail-box'
import { E2E_DRAFTS_SERVER, putDrafts } from './mail-draft-rows'
import { button, folder, heading, openBox, row, scrollTo } from './mail-page'
import { removeMember } from './mail-remove'
import { findRow, makeSharedMailbox } from './mail-rows'

test.use(E2E_DRAFTS_SERVER)

type Page = Parameters<typeof loginAs>[0]
type Server = Parameters<typeof withMailbox>[0]

const numbered = (count: number, word: string) =>
    Array.from({ length: count }, (_, index) => `${word} ${index + 1}.`)

async function openDrafts(page: Page, person: NewMember, mailbox: string) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
    // The own mailbox is open at first. A shared one is closed
    if (mailbox !== 'Personal') await openBox(page, mailbox)
    await folder(page, mailbox, 'Drafts').click()
    await expect(heading(page, 'Drafts')).toBeVisible()
}

async function ownDrafts(
    server: Server,
    member: NewMember,
    subjects: string[],
    textBytes?: number
) {
    const person = await withMailbox(server, member)
    const profile = await findRow(server, 'mailproto/profiles', 'user', person.id)
    putDrafts({ mailbox: String(profile.inbox), author: person.id, subjects, textBytes })
    return person
}

test('drafts come ten at a time, and the list stops after 20 pages', async ({
    page,
    newMember,
    server,
}) => {
    const person = await ownDrafts(server, await newMember(), numbered(201, 'Draft'))
    await openDrafts(page, person, 'Personal')
    await expect(folder(page, 'Personal', 'Drafts')).toHaveAccessibleName('Drafts 201')
    await expect(row(page, 'Draft 201.')).toBeVisible()
    await scrollTo(page, 'Draft 2.')
    await expect(page.getByText('Use search or a filter to see older mail')).toBeVisible()
    await expect(row(page, 'Draft 1.')).toHaveCount(0)
})

// G156: a page of drafts comes with the texts, so ten large drafts are 10 MiB
test('ten drafts of 1 MiB each give rows or an error, and no endless wait', async ({
    page,
    newMember,
    server,
}) => {
    const person = await ownDrafts(server, await newMember(), numbered(10, 'Large'), 1024 * 1024)
    await openDrafts(page, person, 'Personal')
    await expect(row(page, 'Large 10.').or(button(page, 'Try again'))).toBeVisible()
})

test('a draft opens as its text, and Back goes to the drafts', async ({
    page,
    newMember,
    server,
}) => {
    const person = await ownDrafts(server, await newMember(), ['Not sent yet'], 14)
    await openDrafts(page, person, 'Personal')
    await row(page, 'Not sent yet').click()
    await expect(heading(page, 'Not sent yet')).toBeVisible()
    await expect(page.getByText('word word word')).toBeVisible()
    await button(page, 'Back').click()
    await expect(heading(page, 'Drafts')).toBeVisible()
})

test('a draft of another member has the name of that member', async ({
    page,
    newMember,
    server,
}) => {
    const reader = await newMember()
    const writer = await newMember()
    const box = `Team ${reader.id.slice(-6)}`
    const mailbox = await makeSharedMailbox(server, box, [{ user: reader.id }, { user: writer.id }])
    await withMailbox(server, reader)
    const name = 'Pat Writer'
    await renameElsewhere(server, writer, name)
    putDrafts({ mailbox, author: writer.id, subjects: ['From the other one.'] })
    putDrafts({ mailbox, author: reader.id, subjects: ['From me.'] })

    await openDrafts(page, reader, box)
    await expect(row(page, 'From the other one.')).toContainText(`Draft of ${name}`)
    await expect(row(page, 'From me.')).toBeVisible()
    await expect(row(page, 'From me.')).not.toContainText('Draft of')
})

test('a draft of a removed person keeps their name', async ({
    page,
    newMember,
    browser,
    server,
}) => {
    const reader = await newMember()
    const writer = await newMember()
    const box = `Left ${reader.id.slice(-6)}`
    const mailbox = await makeSharedMailbox(server, box, [{ user: reader.id }, { user: writer.id }])
    await withMailbox(server, reader)
    const name = `Gone ${writer.id.slice(-6)}`
    await renameElsewhere(server, writer, name)
    putDrafts({ mailbox, author: writer.id, subjects: ['Left unsent.'] })

    await removeMember(page, { email: writer.email, name }, reader.email)

    const context = await browser.newContext()
    const other = await context.newPage()
    await openDrafts(other, reader, box)
    await expect(row(other, 'Left unsent.')).toContainText(`Draft of ${name}`)
    await context.close()
})
