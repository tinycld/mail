// Which new messages of one window are in the notification of one person. Pure: the job reads the rows, this decides.

/** A message that is still in the inbox, not read, not junk and with no virus at the end of the window. */
export interface NewMessage {
    id: string
    thread: string
    /** In lower case. Empty for a mail with no sender. */
    from: string
    sender: string
    subject: string
    receivedAt: number
}

export interface Person {
    /** In lower case. */
    ownAddresses: ReadonlySet<string>
    isImportantOnly: boolean
}

/**
 * Newest first. `isKnown` is asked only for a person who wants known senders only. Its `null` counts as known: a server
 * with no address book loses no notification.
 */
export async function messagesFor(
    messages: readonly NewMessage[],
    person: Person,
    isKnown: (from: string) => Promise<boolean | null>
): Promise<NewMessage[]> {
    const others = messages
        .filter(({ from }) => !person.ownAddresses.has(from))
        .sort((a, b) => b.receivedAt - a.receivedAt || (a.id < b.id ? 1 : -1))
    if (!person.isImportantOnly) return others
    const answers = new Map<string, boolean | null>()
    const known: NewMessage[] = []
    for (const message of others) {
        if (!answers.has(message.from)) answers.set(message.from, await isKnown(message.from))
        if (answers.get(message.from) !== false) known.push(message)
    }
    return known
}

/** The texts and the page of the notification of these messages, newest first. There is at least one. */
export function noticeOf(messages: readonly NewMessage[], mailbox: string) {
    const [newest] = messages
    const record = { collection: 'mailproto/messages', id: newest.id }
    if (messages.length === 1) {
        return {
            title: `New mail from ${newest.sender}`,
            body: newest.subject || '(no subject)',
            path: `/a/mail/${newest.thread}?message=${newest.id}`,
            record,
        }
    }
    return {
        title: `You have ${messages.length} new messages`,
        body: `From ${newest.sender} and others`,
        path: `/a/mail?mailbox=${mailbox}&folder=inbox`,
        record,
    }
}

// A delivery can wait for hours after a failure. An import of old mail has the dates of that mail
const NEW_FOR_MS = 6 * 60 * 60 * 1000

/** Whether a message that arrived now is new mail, and not one of an import. */
export const isNewMail = (receivedAt: number, arrivedAt: number) =>
    arrivedAt - receivedAt < NEW_FOR_MS
