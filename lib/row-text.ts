import { z } from 'zod'

// A JSON field of `threads`: the server keeps at most 10 senders
const sendersSchema = z.array(z.object({ address: z.string(), name: z.string().nullish() }))

/** The subject and the sender text of the row of a thread. The one place that reads them from the row. */
export function rowText({
    latest_subject,
    senders,
}: {
    latest_subject?: string | null
    senders?: unknown
}) {
    const read = sendersSchema.safeParse(senders)
    return {
        subject: latest_subject ?? '',
        sender: (read.data ?? []).map(({ address, name }) => name || address).join(', '),
    }
}
