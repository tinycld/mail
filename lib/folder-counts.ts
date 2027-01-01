/** The number of each folder of one aggregate. One that ended with an error does not count again, so it gives none. */
export const numbersOf = (
    groups: readonly { folder: string; messages: number }[] | undefined,
    isFailed: boolean
) => new Map(isFailed ? [] : groups?.map(group => [group.folder, group.messages]))
