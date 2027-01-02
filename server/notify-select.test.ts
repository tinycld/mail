import { describe, expect, test } from 'vitest'
import {
    isBadMail,
    isNewMail,
    messagesFor,
    type NewMessage,
    noticeOf,
    type Person,
} from './notify-select'

const message = (id: string, from: string, receivedAt: number): NewMessage => ({
    id,
    thread: `t${id}`,
    from,
    sender: from,
    subject: `s${id}`,
    receivedAt,
})

const ann = message('1', 'ann@example.test', 1)
const bob = message('2', 'bob@example.test', 2)
const me = message('3', 'me@example.test', 3)
const all = [ann, bob, me]
const person: Person = { ownAddresses: new Set(['me@example.test']), isImportantOnly: false }
const important = { ...person, isImportantOnly: true }
const ids = (messages: NewMessage[]) => messages.map(({ id }) => id)
const box = { id: 'box', name: 'Team' }

describe('messagesFor', () => {
    test('leaves out the own mail, newest first', async () => {
        expect(ids(await messagesFor(all, person, async () => false))).toEqual(['2', '1'])
    })

    test('important mode keeps the known senders only', async () => {
        const isKnown = async (from: string) => from === ann.from
        expect(ids(await messagesFor(all, important, isKnown))).toEqual(['1'])
    })

    test('important mode counts no answer as known', async () => {
        expect(ids(await messagesFor(all, important, async () => null))).toEqual(['2', '1'])
    })

    test('asks one time for each sender', async () => {
        const asked: string[] = []
        await messagesFor([ann, { ...ann, id: '4' }], important, async from => {
            asked.push(from)
            return true
        })
        expect(asked).toEqual([ann.from])
    })
})

describe('noticeOf', () => {
    test('one message has its sender, its subject and its link', () => {
        expect(noticeOf([ann], box)).toMatchObject({
            title: 'New mail from ann@example.test',
            body: 's1',
            path: '/a/mail/t1?message=1',
            record: { collection: 'mailproto/messages', id: '1' },
        })
    })

    test('more messages give a count and the mailbox, with no sender, and are about the mailbox', () => {
        expect(noticeOf([bob, ann], box)).toEqual({
            title: 'You have 2 new messages',
            body: 'Team',
            path: '/a/mail?mailbox=box&folder=inbox',
            record: { collection: 'mailproto/mailboxes', id: 'box' },
        })
    })
})

// No function of a test server makes a virus: no scanner is there
test('junk and a virus give no notification', () => {
    expect(['accept', 'junk', 'virus', null].filter(isBadMail)).toEqual(['junk', 'virus'])
})

test('a person with no address gets a mail that has no sender', async () => {
    const nobody = { ownAddresses: new Set(['']), isImportantOnly: false }
    const unsigned = { ...ann, from: '' }
    expect(ids(await messagesFor([unsigned], nobody, async () => null))).toEqual(['1'])
})

test('an import of old mail is not new mail', () => {
    const hour = 60 * 60 * 1000
    const now = 1000 * hour
    const old = Array.from({ length: 5000 }, (_, at) => now - (7 + at) * hour)
    expect(old.filter(receivedAt => isNewMail(receivedAt, now))).toEqual([])
    expect(isNewMail(now - hour, now)).toBe(true)
})
