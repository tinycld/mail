// Many mails for the specs of the list. They come by SMTP, which is the one way to write a message
import { expect, loginAs, navigateToPackage, signInOnDevice } from '@tinycld/core/e2e-helpers'
import type { mail, Person } from './mail-box'
import { deliverAll } from './smtp'

type Page = Parameters<typeof loginAs>[0]
type Server = Parameters<typeof mail>[0]

// The server takes few connections from one address in a short time
export const CONNECTIONS = 4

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
    // The order of these mails is of no interest
    const parts = Array.from({ length: CONNECTIONS }, (_, part) =>
        mails.filter((_, index) => index % CONNECTIONS === part)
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

/**
 * Waits for the end of the jobs of the delivery of `all` mails. Each mail has one, which writes its arrival row, and they
 * go on after the last mail: the server then answers the page late. Each step must see more rows than the one before.
 */
export async function deliveryDone(server: Server, person: Person, all: number) {
    const auth = await signInOnDevice(server, person)
    const arrivals = async () => {
        let count = 0
        let cursor: string | undefined
        do {
            const response = await auth.fetch('/api/ferrobase/v1/records/query', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ collection: 'mail/arrivals', limit: 200, cursor }),
            })
            expect(response.status).toBe(200)
            const page = (await response.json()) as { records: unknown[]; nextCursor?: string }
            count += page.records.length
            cursor = page.records.length === 200 ? page.nextCursor : undefined
        } while (cursor)
        return count
    }
    let done = 0
    while (done < all) {
        const before = done
        await expect
            .poll(async () => {
                done = await arrivals()
                return done
            })
            .toBeGreaterThan(before)
    }
}

export async function openMail(page: Page, person: Person) {
    await loginAs(page, person.email, person.password)
    await navigateToPackage(page, 'mail')
}
