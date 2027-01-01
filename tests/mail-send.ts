// Many mails for the specs of the list. They come by SMTP, which is the one way to write a message
import { loginAs, navigateToPackage } from '@tinycld/core/e2e-helpers'
import type { mail, Person } from './mail-box'
import { deliverAll } from './smtp'

type Page = Parameters<typeof loginAs>[0]
type Server = Parameters<typeof mail>[0]

// A few connections at a time: the order of these mails is of no interest
const AT_ONCE = 5

export const numbered = (count: number, subject: (n: number) => string) =>
    Array.from({ length: count }, (_, index) => subject(index + 1))

/** One mail for each subject, some on each of a few connections. */
export async function sendAll(
    server: Server,
    person: Person,
    subjects: string[],
    headers?: Record<string, string>
) {
    const port = server.listeners['mailproto.smtp']?.port
    if (port === undefined) throw new Error('the server has no SMTP listener')
    const mails = subjects.map(subject => ({
        from: 'writer@example.test',
        to: person.address,
        subject,
        text: 'Hello.',
        headers,
    }))
    const parts = Array.from({ length: AT_ONCE }, (_, part) =>
        mails.filter((_, index) => index % AT_ONCE === part)
    )
    await Promise.all(parts.map(part => deliverAll(port, part)))
}

/** One thread: a first mail and its replies. */
export async function talk(server: Server, person: Person, subject: string, replies: number) {
    const root = `<talk-${person.id}-${subject.replaceAll(/\W/g, '')}@example.test>`
    await sendAll(server, person, [subject], { 'Message-ID': root })
    const answers = numbered(replies, () => `Re: ${subject}`)
    await sendAll(server, person, answers, { 'In-Reply-To': root, References: root })
}

export async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}
