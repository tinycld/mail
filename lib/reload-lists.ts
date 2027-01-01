interface Store {
    readonly status: string
    cleanup(options?: { dependents?: boolean }): Promise<void>
}

interface LiveQuery extends Store {
    reload(): Promise<void>
}

/** Reads the rows of a live query again, also after a failure. `sources` are the collections that it reads. */
export async function reloadList(sources: Store[], query: LiveQuery | null | undefined) {
    // `reload` refuses a collection that crashed. A cleanup ends the crash, and `reload` then starts it again
    const crashed = sources.filter(source => source.status === 'crashed')
    await Promise.all(crashed.map(source => source.cleanup({ dependents: true })))
    if (query?.status === 'crashed') await query.cleanup()
    await query?.reload()
}
