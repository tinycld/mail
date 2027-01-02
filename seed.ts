// The rows that only specs need. `mailproto` is the store: only the server writes a message, so a seed writes the rows,
// with the shapes that its reconciler and its seed give them. The drafts are here only until the screen to write a mail
// is there: the PR of that screen makes these drafts through the UI. The large inbox and the long list stay: their mails
// by SMTP take the server longer than a hook of a spec has
import { defineSeed, type SeedContext } from '@ferrobase/client/seed'
import {
    ACTOR,
    DRAFTERS,
    LISTER,
    LONG_TALK,
    numbered,
    SEEDED_PASSWORD,
    type SeededPerson,
    SHARED,
    TALKS,
    TIED,
    TIED_MAILS,
} from './shared/seeded'

const FOLDERS = [
    { special: 'inbox', name: 'Inbox' },
    { special: 'sent', name: 'Sent' },
    { special: 'drafts', name: 'Drafts' },
    { special: 'archive', name: 'Archive' },
    { special: 'junk', name: 'Junk' },
    { special: 'trash', name: 'Trash' },
] as const

/** The most files that one call of the server holds open. */
const FILES_AT_ONCE = 4

/** The most rows that one batch gets here. */
const OPS_AT_ONCE = 200

interface Box {
    id: string
    drafts: string
    inbox: string
}

/** A mailbox with its six folders. */
async function mailbox(
    ctx: SeedContext,
    row: { kind: 'personal' | 'shared'; name: string; owner?: string; display_name?: string }
): Promise<Box> {
    const id = ctx.newId()
    await ctx.db.create('mailproto/mailboxes', { id, ...row })
    let drafts = ''
    let inbox = ''
    for (const { special, name } of FOLDERS) {
        const folder = ctx.newId()
        await ctx.db.create('mailproto/folders', { id: folder, mailbox: id, special, name })
        if (special === 'drafts') drafts = folder
        if (special === 'inbox') inbox = folder
    }
    return { id, drafts, inbox }
}

const owner = (ctx: SeedContext, box: Box, user: string) =>
    ctx.db.create('mailproto/members', {
        id: ctx.newId(),
        mailbox: box.id,
        user,
        role: 'owner',
    })

/** A person with a personal mailbox, as the reconciler makes it. */
async function person(ctx: SeedContext, { email, name }: SeededPerson) {
    const { id } = await ctx.users.create({
        email,
        name,
        role: 'member',
        password: SEEDED_PASSWORD,
    })
    const local = email.replace(/@.*/, '')
    const box = await mailbox(ctx, {
        kind: 'personal',
        name: local,
        owner: id,
        display_name: name,
    })
    await owner(ctx, box, id)
    await ctx.db.create('mailproto/profiles', {
        id: ctx.newId(),
        user: id,
        email_name: local,
        inbox: box.id,
    })
    return { id, box }
}

async function shared(ctx: SeedContext, name: string, users: string[]) {
    const box = await mailbox(ctx, { kind: 'shared', name })
    for (const user of users) await owner(ctx, box, user)
    return box
}

/** A raw file for each message: a file has one place only. */
async function rawFiles(ctx: SeedContext, count: number) {
    const body = new TextEncoder().encode('Subject: seeded\r\n\r\nHello.\r\n')
    const ids: string[] = []
    for (let from = 0; from < count; from += FILES_AT_ONCE) {
        const put = Array.from({ length: Math.min(FILES_AT_ONCE, count - from) }, () =>
            ctx.files.put(body, { name: 'seeded.eml', type: 'message/rfc822' })
        )
        for (const { id } of await Promise.all(put)) ids.push(id)
    }
    return ids
}

/** Mails of one message each, all of one time. */
async function seedTied(ctx: SeedContext) {
    const { box } = await person(ctx, TIED)
    const at = ctx.clock.at('+0d')
    const talks = numbered(TIED_MAILS, 'Tied').map(subject => ({
        subject,
        latest: at,
        messages: 1,
    }))
    await conversations(ctx, box, talks)
}

/** Drafts of `author`, one second apart, the last subject the newest. */
async function drafts(
    ctx: SeedContext,
    box: Box,
    author: string,
    subjects: string[],
    textBytes = 6
) {
    const raws = await rawFiles(ctx, subjects.length)
    const text = 'word '.repeat(Math.ceil(textBytes / 5)).slice(0, textBytes)
    const first = ctx.clock.at('+0d') - subjects.length * 1000
    // One write for each draft: a draft can be large
    for (const [index, subject] of subjects.entries()) {
        const message = ctx.newId()
        const received_at = first + index * 1000
        await ctx.db.batch([
            {
                create: 'mailproto/messages',
                record: {
                    id: message,
                    mailbox: box.id,
                    raw: raws[index],
                    size: textBytes,
                    direction: 'draft',
                    sent_by: author,
                    subject,
                    body_text: text,
                    snippet: text.slice(0, 100),
                    received_at,
                },
            },
            {
                create: 'mailproto/states',
                record: {
                    id: ctx.newId(),
                    message,
                    mailbox: box.id,
                    folder: box.drafts,
                    seen: true,
                    draft: true,
                    received_at,
                },
            },
        ])
    }
}

interface Talk {
    subject: string
    latest: number
    messages: number
}

/** The rows of one conversation of unread mails in the inbox, with the shapes that a delivery writes. */
function talkOps(ctx: SeedContext, box: Box, { subject, latest }: Talk, raws: string[]) {
    const thread = ctx.newId()
    const from = { from_name: 'Writer', from_address: 'writer@example.test' }
    const count = raws.length
    const head = [
        {
            create: 'mailproto/threads' as const,
            record: {
                id: thread,
                mailbox: box.id,
                subject: subject.toLowerCase(),
                snippet: 'Hello.',
                latest_at: latest,
                message_count: count,
                participants: from.from_address,
                latest_subject: count > 1 ? `Re: ${subject}` : subject,
                senders: [{ address: from.from_address, name: from.from_name }],
            },
        },
        {
            create: 'mailproto/thread_states' as const,
            record: {
                id: ctx.newId(),
                thread,
                mailbox: box.id,
                latest_at: latest,
                unread: count,
                total: count,
                folders: 'inbox',
            },
        },
    ]
    const mails = raws.flatMap((raw, index) => {
        const message = ctx.newId()
        const received_at = latest - (count - 1 - index) * 1000
        return [
            {
                create: 'mailproto/messages' as const,
                record: {
                    ...from,
                    id: message,
                    mailbox: box.id,
                    thread,
                    raw,
                    size: 6,
                    direction: 'in' as const,
                    subject: index === 0 ? subject : `Re: ${subject}`,
                    body_text: 'Hello.',
                    snippet: 'Hello.',
                    received_at,
                },
            },
            {
                create: 'mailproto/states' as const,
                record: {
                    id: ctx.newId(),
                    message,
                    mailbox: box.id,
                    thread,
                    folder: box.inbox,
                    received_at,
                },
            },
        ]
    })
    return [...head, ...mails]
}

/** In parts over all of them: one write for each conversation makes the seed of a long list too slow for a spec. */
async function conversations(ctx: SeedContext, box: Box, talks: Talk[]) {
    const raws = await rawFiles(
        ctx,
        talks.reduce((sum, talk) => sum + talk.messages, 0)
    )
    const ops: ReturnType<typeof talkOps> = []
    let used = 0
    for (const talk of talks) {
        ops.push(...talkOps(ctx, box, talk, raws.slice(used, used + talk.messages)))
        used += talk.messages
    }
    for (let from = 0; from < ops.length; from += OPS_AT_ONCE) {
        await ctx.db.batch(ops.slice(from, from + OPS_AT_ONCE))
    }
}

/** One conversation of `LONG_TALK.messages`, and older mails of one message each. */
async function seedLongList(ctx: SeedContext) {
    const { box } = await person(ctx, LISTER)
    const end = ctx.clock.at('+0d')
    const longFrom = end - LONG_TALK.messages * 1000
    const older = numbered(LONG_TALK.older, 'Older').map((subject, index) => ({
        subject,
        latest: longFrom - (LONG_TALK.older - index) * 1000,
        messages: 1,
    }))
    const long = { subject: LONG_TALK.subject, latest: end, messages: LONG_TALK.messages }
    await conversations(ctx, box, [...older, long])
}

async function seedActions(ctx: SeedContext) {
    const { box } = await person(ctx, ACTOR)
    const end = ctx.clock.at('+0d')
    const subjects = numbered(TALKS.count, 'Talk')
    const talks = subjects.map((subject, index) => ({
        subject,
        latest: end - (subjects.length - index) * TALKS.messages * 1000,
        messages: TALKS.messages,
    }))
    await conversations(ctx, box, talks)
}

async function seedManyDrafts(ctx: SeedContext) {
    const pages = await person(ctx, DRAFTERS.pages)
    await drafts(ctx, pages.box, pages.id, numbered(201, 'Draft'))
    const large = await person(ctx, DRAFTERS.large)
    await drafts(ctx, large.box, large.id, numbered(10, 'Large'), 1024 * 1024)
}

async function seedDrafts(ctx: SeedContext) {
    const open = await person(ctx, DRAFTERS.open)
    await drafts(ctx, open.box, open.id, ['Not sent yet'], 14)

    const reader = await person(ctx, DRAFTERS.reader)
    const writer = await person(ctx, DRAFTERS.writer)
    const team = await shared(ctx, SHARED.team, [reader.id, writer.id])
    await drafts(ctx, team, writer.id, ['From the other one.'])
    await drafts(ctx, team, reader.id, ['From me.'])

    const stayer = await person(ctx, DRAFTERS.stayer)
    const leaver = await person(ctx, DRAFTERS.leaver)
    const left = await shared(ctx, SHARED.left, [stayer.id, leaver.id])
    await drafts(ctx, left, leaver.id, ['Left unsent.'])
}

export default defineSeed(async ctx => {
    if (ctx.env === 'test-drafts') await seedDrafts(ctx)
    if (ctx.env === 'test-drafts-many') await seedManyDrafts(ctx)
    if (ctx.env === 'test-actions') await seedActions(ctx)
    if (ctx.env === 'test-long-list') {
        await seedLongList(ctx)
        await seedTied(ctx)
    }
})
