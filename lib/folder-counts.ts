interface Made {
    /** The folders that the aggregate counts. */
    key: string
    /** The address of the app at the time. */
    place: string
}

/**
 * Whether an aggregate still serves. One that ended with an error does not start again, so it is made again at the next
 * choice of the person, which changes the address.
 */
export const isKept = (known: Made | undefined, asked: Made, hasFailed: boolean) =>
    known !== undefined && known.key === asked.key && (!hasFailed || known.place === asked.place)

/** The number of each folder of one aggregate. One that ended with an error does not count again, so it gives none. */
export const numbersOf = (
    groups: readonly { folder: string; messages: number }[] | undefined,
    isFailed: boolean
) => new Map(isFailed ? [] : groups?.map(group => [group.folder, group.messages]))
