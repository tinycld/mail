// One real SMTP transaction with a server on 127.0.0.1, for the tests that need a mail to come in. It knows only what the
// listener of a test needs: no TLS and no sign-in. Only tests load this file, in Vitest and in Playwright.
import { randomUUID } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { createInterface } from 'node:readline'

export interface Attachment {
    name: string
    type: string
    content: string | Uint8Array
    /** For an image that the HTML shows as `cid:<contentId>`: the part is inline. */
    contentId?: string
}

export interface Mail {
    from: string
    to: string
    subject: string
    text: string
    html?: string
    attachments?: Attachment[]
    /**
     * Header fields, such as `In-Reply-To`. A name that the helper writes itself (`From`, `Date`, `Message-ID`) takes the
     * place of that field. A list writes the field one time for each value, and `null` leaves the field out.
     */
    headers?: Record<string, string | string[] | null>
    /** The sender of the envelope, when it is not `from`. Empty for a bounce or a receipt. */
    envelopeFrom?: string
}

/** Delivers one mail. It rejects with the reply line of the server when the server refuses a step. */
export const deliver = (port: number, mail: Mail) => deliverAll(port, [mail])

/**
 * Delivers mails in this order on one connection. A spec with hundreds of mails needs this: the server takes 600
 * connections in 5 minutes from one address.
 */
export async function deliverAll(port: number, mails: Mail[]): Promise<void> {
    const socket = connect({ host: '127.0.0.1', port })
    try {
        await session(socket, mails)
    } finally {
        socket.destroy()
    }
}

async function session(socket: Socket, mails: Mail[]): Promise<void> {
    const replies = repliesOf(socket)
    const expect = async (step: string) => {
        const reply = await replies()
        if (!/^[23]/.test(reply)) throw new Error(`SMTP ${step}: ${reply}`)
    }
    const send = (step: string, line: string) => {
        socket.write(`${line}\r\n`)
        return expect(step)
    }

    await expect('greeting')
    await send('EHLO', 'EHLO client.example.test')
    for (const mail of mails) {
        await send('MAIL', `MAIL FROM:<${mail.envelopeFrom ?? mail.from}> BODY=8BITMIME`)
        await send('RCPT', `RCPT TO:<${mail.to}>`)
        await send('DATA', 'DATA')
        // A line that starts with a dot gets a second one, so that no line of the mail ends the data. Only CRLF ends a
        // line: a lone CR or U+2028 does not
        await send('message', `${messageOf(mail).replace(/(^|\r\n)\./g, '$1..')}\r\n.`)
    }
    await send('QUIT', 'QUIT')
}

/** A function that gives the next reply of the server: its last line, after the lines with `-`. */
function repliesOf(socket: Socket): () => Promise<string> {
    let failure: Error | undefined
    socket.on('error', error => {
        failure = error
    })
    const lines = createInterface({ input: socket })[Symbol.asyncIterator]()
    return async () => {
        for (;;) {
            const { value, done } = await lines.next()
            if (done) throw failure ?? new Error('SMTP: the server closed the connection')
            if (/^\d{3}(?: |$)/.test(value)) return value
        }
    }
}

const withCrlf = (text: string) => text.replace(/\r?\n/g, '\r\n')

/** A header value with other characters than ASCII, as RFC 2047 writes it. */
const encodedWord = (value: string) =>
    /^[\x20-\x7e]*$/.test(value) ? value : `=?utf-8?B?${Buffer.from(value).toString('base64')}?=`

interface Part {
    headers: string[]
    body: string
}

const textPart = (type: string, text: string): Part => ({
    headers: [`Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: 8bit'],
    body: withCrlf(text),
})

const filePart = ({ name, type, content, contentId }: Attachment): Part => ({
    headers: [
        `Content-Type: ${type}; name="${encodedWord(name)}"`,
        `Content-Disposition: ${contentId ? 'inline' : 'attachment'}; filename="${encodedWord(name)}"`,
        ...(contentId ? [`Content-ID: <${contentId}>`] : []),
        'Content-Transfer-Encoding: base64',
    ],
    body: (
        Buffer.from(content)
            .toString('base64')
            .match(/.{1,76}/g) ?? []
    ).join('\r\n'),
})

const entity = ({ headers, body }: Part) => `${headers.join('\r\n')}\r\n\r\n${body}`

function multipart(subtype: string, parts: Part[]): Part {
    const boundary = randomUUID()
    const body = parts.map(part => `--${boundary}\r\n${entity(part)}\r\n`).join('')
    return {
        headers: [`Content-Type: multipart/${subtype}; boundary="${boundary}"`],
        body: `${body}--${boundary}--`,
    }
}

function bodyOf({ text, html, attachments = [] }: Mail): Part {
    const plain = textPart('text/plain', text)
    const main =
        html === undefined ? plain : multipart('alternative', [plain, textPart('text/html', html)])
    if (attachments.length === 0) return main
    return multipart('mixed', [main, ...attachments.map(filePart)])
}

function messageOf(mail: Mail): string {
    const body = bodyOf(mail)
    const fields: NonNullable<Mail['headers']> = {
        From: `<${mail.from}>`,
        To: `<${mail.to}>`,
        Subject: encodedWord(mail.subject),
        Date: new Date().toUTCString().replace('GMT', '+0000'),
        'Message-ID': `<${randomUUID()}@example.test>`,
        'MIME-Version': '1.0',
        ...mail.headers,
    }
    const lines = Object.entries(fields).flatMap(([name, value]) =>
        value === null ? [] : [value].flat().map(each => `${name}: ${each}`)
    )
    return entity({ headers: [...lines, ...body.headers], body: body.body })
}
