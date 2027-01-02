// Many mails for the specs of the list. They come by SMTP, which is the one way to write a message
import { loginAs, navigateToPackage } from '@tinycld/core/e2e-helpers'
import { deliverOnFew, fromOutside, type mail, type Person, smtpPort } from './mail-box'
import type { Mail } from './smtp'

type Page = Parameters<typeof loginAs>[0]
type Server = Parameters<typeof mail>[0]

export const numbered = (count: number, subject: (n: number) => string) =>
    Array.from({ length: count }, (_, index) => subject(index + 1))

export const numberedMails = (person: Person, count: number, subject: (n: number) => string) =>
    numbered(count, subject).map(title => fromOutside(person.address, title))

/** The first mail of a thread and its replies. */
function talk(person: Person, subject: string, replies: number): [Mail, Mail[]] {
    const root = `<talk-${person.id}-${subject.replaceAll(/\W/g, '')}@example.test>`
    const first = { ...fromOutside(person.address, subject), headers: { 'Message-ID': root } }
    const reply = {
        ...fromOutside(person.address, `Re: ${subject}`),
        headers: { 'In-Reply-To': root, References: root },
    }
    return [first, Array.from({ length: replies }, () => reply)]
}

/** Delivers one thread: the replies come after the first mail, so each one finds it. */
export async function deliverTalk(
    server: Server,
    person: Person,
    subject: string,
    replies: number
) {
    const [first, rest] = talk(person, subject, replies)
    await deliverOnFew(smtpPort(server), [first])
    await deliverOnFew(smtpPort(server), rest)
}

export async function openMail(page: Page, person: Pick<Person, 'email' | 'password'>) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}
