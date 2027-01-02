// The notification of a message has its sender and subject. A message that is deleted after the job read it must get
// none, so the transaction that sends reads the messages again

/** The server takes at most 100 values in a list. */
const PART = 100

interface Reads {
    find(
        collection: 'mailproto/messages',
        query: { where: { id: { _in: string[] } }; fields: []; limit: number }
    ): Promise<readonly { id: string }[]>
}

/** Each notice with the messages that are still there, and no notice with none. */
export async function withoutDeleted<
    M extends { id: string },
    N extends { messages: M[]; users: string[] },
>(tx: Reads, notices: readonly N[]) {
    const ids = [...new Set(notices.flatMap(({ messages }) => messages.map(({ id }) => id)))]
    const there = new Set<string>()
    for (let from = 0; from < ids.length; from += PART) {
        const part = ids.slice(from, from + PART)
        const query = { where: { id: { _in: part } }, fields: [] as [], limit: PART }
        const rows = await tx.find('mailproto/messages', query)
        for (const { id } of rows) there.add(id)
    }
    return notices
        .map(notice => ({ ...notice, messages: notice.messages.filter(({ id }) => there.has(id)) }))
        .filter(({ messages }) => messages.length > 0)
}
