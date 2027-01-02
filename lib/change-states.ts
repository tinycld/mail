// Reads the state rows of the threads of an action and writes them: in one write up to the bound, else in parts that
// run one after the other. Nothing here is state of a screen, so an action goes on when the page changes.
// A closed app ends it: the written parts stay, and nothing writes the rest later (the connection has no offline queue)

import type { Connection, FerrobaseCollection } from '@ferrobase/client'
import { createLiveQueryCollection, inArray } from '@tanstack/db'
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

/**
 * A part of a large action failed, or the connection was lost between two parts. Also a small action whose write got no
 * answer.
 */
export class Stopped extends Error {
    constructor(
        readonly written: RowChange[],
        readonly total: number,
        /** The threads of the parts that did not end. */
        readonly rest: string[],
        cause?: unknown,
        /** Sent with no answer: the server can have stored them. */
        readonly maybe: RowChange[] = [],
        /** The ids of the rows that did not change. */
        readonly notRun: string[] = []
    ) {
        super('the action stopped', { cause })
    }
}

// `closed`: the connection closed before the answer. `offline` is not here: such a write was never sent
const NO_ANSWER = ['unknown_outcome', 'closed']

const hasNoAnswer = (error: unknown) =>
    NO_ANSWER.includes((error as { code?: string } | undefined)?.code ?? '')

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
    write: (states: States, changes: RowChange[]) => Promise<void>
}

interface Held {
    rows: StateRow[]
    release: () => Promise<unknown>
}

/** Waits for the rows. With no network the load has no end, so it has a limit. */
export async function ready<T>(load: Promise<T>, failure = new Error('the rows did not load')) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(failure), LOAD_MS)
    })
    try {
        return await Promise.race([load, late])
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

/** The state rows of these threads, held until `release`. */
export const holdStates = (states: States, threads: string[]) =>
    together(states, listsOf(threads), threads.length)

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
            let sent: RowChange[] = []
            try {
                if (wasLost || connection.status() !== 'open') throw new Error('no connection')
                const held = await together(states, listsOf(part.threads), part.threads.length)
                try {
                    const now = plan(held.rows).filter(change => part.ids.has(change.id))
                    sent = now
                    await writeSome(writer, now)
                    for (const change of now) written.push(change)
                    sent = []
                } finally {
                    await held.release()
                }
            } catch (error) {
                const later = parts.slice(index)
                const maybe = hasNoAnswer(error) ? sent : []
                const done = new Set([...written, ...maybe].map(change => change.id))
                throw new Stopped(
                    written,
                    changes.length,
                    later.flatMap(one => one.threads),
                    error,
                    maybe,
                    later.flatMap(one => [...one.ids]).filter(id => !done.has(id))
                )
            }
            progress(written.length, changes.length)
        }
    } finally {
        stopListening?.()
    }
    return written
}

const writeSome = async ({ states, write }: Writer, changes: RowChange[]) => {
    if (changes.length > 0) await write(states, changes)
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
            await writeSome(writer, changes)
        } catch (error) {
            if (!hasNoAnswer(error)) throw error
            throw new Stopped([], changes.length, change.threads, error, changes)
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
