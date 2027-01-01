// Reads the state rows of the threads of an action and writes them: in one write up to the bound, else in parts that
// run one after the other. Nothing here is state of a screen, so an action goes on when the page changes.
// A closed app ends it: the written parts stay, and nothing writes the rest later (the connection has no offline queue)

import type { Connection, FerrobaseCollection } from '@ferrobase/client'
import { createLiveQueryCollection, inArray } from '@tanstack/db'
import { atomic, performMutations } from '@tinycld/core/client/lib/mutations'
import type mailproto from '../shared/mailproto'
import { MOST_STATES_IN_A_WRITE } from '../shared/write-limits'
import { MOST_IN_LIST } from './list-scope'
import type { RowChange, StateRow } from './rows-to-change'
import { writeParts } from './write-parts'
import { conversationRefusal, writeRefusal } from './write-refusal'

const LOAD_MS = 15_000

export type States = FerrobaseCollection<typeof mailproto.states>

export interface Change {
    threads: string[]
    plan: (rows: StateRow[]) => RowChange[]
}

/** The action is refused before its first write. The message is the text for the person. */
export class Refused extends Error {}

/** A large action is on its way. */
export class Busy extends Error {}

/** A part of a large action failed, or the connection was lost between two parts. */
export class Stopped extends Error {
    constructor(
        readonly written: RowChange[],
        readonly total: number,
        /** The threads of the parts that were not written. */
        readonly rest: string[],
        cause?: unknown
    ) {
        super('the action stopped', { cause })
    }
}

export interface Runs {
    mustWait: (threads: readonly string[], isLarge: boolean) => boolean
    start: (threads: readonly string[]) => void
    end: () => void
}

export interface Writer {
    states: States
    connection: Pick<Connection, 'status' | 'onReady'>
    runs: Runs
    /** Called for a large action only: before its first part and after each part. */
    progress: (done: number, total: number) => void
}

interface Held {
    rows: StateRow[]
    release: () => Promise<unknown>
}

/** Waits for the rows. With no network the load has no end, so it has a limit. */
async function ready(load: Promise<unknown>) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the rows did not load')), LOAD_MS)
    })
    try {
        await Promise.race([load, late])
    } finally {
        clearTimeout(timer)
    }
}

const isTooManyRows = (error: unknown) =>
    (error as { code?: string } | undefined)?.code === 'too_many_rows'

/**
 * One query of at most `MOST_IN_LIST` threads. When their rows pass the limit of a subscription, each half is read
 * alone, so a thread that passes it alone is known.
 */
async function holdList(states: States, threads: string[]): Promise<Held> {
    const found = createLiveQueryCollection({
        query: q =>
            q
                .from({ state: states })
                .where(({ state }) => inArray(state.thread, threads))
                .orderBy(({ state }) => state.id),
    })
    try {
        await ready(found.toArrayWhenReady())
        return { rows: [...found.toArray], release: () => found.cleanup() }
    } catch (error) {
        await found.cleanup()
        if (!isTooManyRows(error)) throw error
        if (threads.length === 1) throw new Refused(conversationRefusal(1))
        const middle = Math.ceil(threads.length / 2)
        return together(states, [threads.slice(0, middle), threads.slice(middle)], threads.length)
    }
}

async function together(states: States, lists: string[][], chosen: number): Promise<Held> {
    const held: Held[] = []
    const release = () => Promise.all(held.map(one => one.release()))
    try {
        for (const list of lists) held.push(await holdList(states, list))
    } catch (error) {
        await release()
        if (error instanceof Refused) throw new Refused(conversationRefusal(chosen))
        throw error
    }
    return { rows: held.flatMap(one => one.rows), release }
}

const listsOf = (threads: string[]) =>
    Array.from({ length: Math.ceil(threads.length / MOST_IN_LIST) }, (_, part) =>
        threads.slice(part * MOST_IN_LIST, (part + 1) * MOST_IN_LIST)
    )

/**
 * The changes of the action, from the rows as they are at its start. The rows of a small action stay held, for its one
 * write. A large one lets them go: each part reads its own rows again.
 */
async function planned(states: States, { threads, plan }: Change) {
    const changes: RowChange[] = []
    let held: Held[] = []
    const release = () => Promise.all(held.map(one => one.release()))
    try {
        for (const list of listsOf(threads)) {
            const one = await together(states, [list], threads.length)
            held.push(one)
            for (const change of plan(one.rows)) changes.push(change)
            if (changes.length > MOST_STATES_IN_A_WRITE) {
                await release()
                held = []
            }
        }
        // Before the first write: one conversation over the bound refuses the whole action
        const refusal = writeRefusal(changes, threads.length)
        if (refusal !== null) throw new Refused(refusal)
    } catch (error) {
        await release()
        throw error
    }
    return { changes, release }
}

/** One update for the rows that get the same values: one for each row is slow for many rows. */
async function write(states: States, changes: RowChange[]) {
    if (changes.length === 0) return
    const alike = new Map<string, RowChange[]>()
    for (const change of changes) {
        const key = JSON.stringify(change.set)
        const group = alike.get(key)
        if (group) group.push(change)
        else alike.set(key, [change])
    }
    await performMutations(function* () {
        yield atomic(() => {
            for (const group of alike.values()) {
                const set = group[0].set
                states.update(
                    group.map(change => change.id),
                    drafts => {
                        for (const draft of drafts) Object.assign(draft, set)
                    }
                )
            }
        })
    })
}

/**
 * Each part is planned again from the rows of that moment, for the rows of the start only: a row that a person changed
 * since then is left, and mail that came in since then is not in the action.
 */
async function writeInParts(writer: Writer, { plan }: Change, changes: RowChange[]) {
    const { states, connection, progress } = writer
    const parts = writeParts(changes, MOST_STATES_IN_A_WRITE)
    const written: RowChange[] = []
    let wasLost = false
    // A `ready` is a new socket: the one of the start was lost
    const stopListening = connection.onReady?.(() => {
        wasLost = true
    })
    try {
        progress(0, changes.length)
        for (const [index, part] of parts.entries()) {
            try {
                if (wasLost || connection.status() !== 'open') throw new Error('no connection')
                const held = await together(states, listsOf(part.threads), part.threads.length)
                try {
                    const now = plan(held.rows).filter(change => part.ids.has(change.id))
                    await write(states, now)
                    for (const change of now) written.push(change)
                } finally {
                    await held.release()
                }
            } catch (error) {
                const rest = parts.slice(index).flatMap(later => later.threads)
                throw new Stopped(written, changes.length, rest, error)
            }
            progress(written.length, changes.length)
        }
    } finally {
        stopListening?.()
    }
    return written
}

/** Gives the rows that it changed, with their old values. */
export async function changeStates(writer: Writer, change: Change): Promise<RowChange[]> {
    const { states, runs } = writer
    if (runs.mustWait(change.threads, false)) throw new Busy()
    const { changes, release } = await planned(states, change)
    const isLarge = changes.length > MOST_STATES_IN_A_WRITE
    // No wait between this check and `start`: two large actions cannot both pass it
    if (runs.mustWait(change.threads, isLarge)) {
        await release()
        throw new Busy()
    }
    if (!isLarge) {
        try {
            await write(states, changes)
        } finally {
            await release()
        }
        return changes
    }
    runs.start(change.threads)
    try {
        return await writeInParts(writer, change, changes)
    } finally {
        runs.end()
    }
}
