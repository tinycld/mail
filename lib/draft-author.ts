interface Draft {
    sentBy: string | null
    /** The row of the writer. A removed person keeps theirs. */
    writer: { name?: string | null; deleted?: boolean } | undefined
}

/** The text of the row of a draft that is not an own one: who wrote it. Null when there is nothing to say. */
export function authorOf({ sentBy, writer }: Draft, user: string) {
    if (sentBy === user) return null
    if (writer?.name) return `Draft of ${writer.name}`
    return writer?.deleted ? 'Draft of a removed person' : null
}
