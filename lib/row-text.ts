/** The subject and the sender text of the row of a thread. The one place that reads them from the row (G221). */
export function rowText({
    subject,
    participants,
}: {
    subject?: string | null
    participants?: string | null
}) {
    return {
        subject: subject ?? '',
        sender: (participants ?? '').split(',').filter(Boolean).join(', '),
    }
}
