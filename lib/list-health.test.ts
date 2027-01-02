// The health of two lists that read one collection, from the real client over a connection that the test answers for
import { type Connection, FerrobaseError, ferrobaseCollection } from '@ferrobase/client'
import { createCollection, createLiveQueryCollection, eq } from '@tanstack/db'
import { describe, expect, test } from 'vitest'
import mailproto from '../shared/mailproto'
import { isListFull, isMaybeStale } from './list-step'

type Handlers = Parameters<Connection['subscribe']>[2]

const settle = () => new Promise(resolve => setTimeout(resolve, 20))

const full = () => new FerrobaseError('too_many_subscriptions', 'full')

async function twoLists() {
    const subs: Handlers[] = []
    const room = { isFull: false }
    const subscribe: Connection['subscribe'] = (_address, _query, handlers) => {
        subs.push(handlers)
        queueMicrotask(() => {
            if (room.isFull) return handlers.onError?.(full())
            handlers.onSnapshot([], undefined, undefined, 1)
        })
        return () => {}
    }
    // The client asks a connection for more only when a list writes
    const connection = new Proxy({ subscribe } as Connection, {
        get: (target, key) => Reflect.get(target, key) ?? (() => () => {}),
    })
    const states = createCollection(
        ferrobaseCollection({ connection, package: 'mailproto', collection: mailproto.states })
    )
    const list = async (folder: string) => {
        const query = createLiveQueryCollection(q =>
            q.from({ s: states }).where(({ s }) => eq(s.folder, folder))
        )
        query.subscribeChanges(() => {})
        await settle()
        return query
    }
    return { subs, room, list }
}

describe('two lists on one collection', () => {
    test('the server ends the subscription of one: no list is full, both can be stale', async () => {
        const { subs, list } = await twoLists()
        const one = await list('a')
        const other = await list('b')
        expect(isMaybeStale(other.health)).toBe(false)

        subs[0].onError?.(full())
        await settle()
        expect([isListFull(one.health), isListFull(other.health)]).toEqual([false, false])
        expect([isMaybeStale(one.health), isMaybeStale(other.health)]).toEqual([true, true])
    })

    test('a refused first load is full for its own list only', async () => {
        const { room, list } = await twoLists()
        const one = await list('a')
        room.isFull = true
        const refused = await list('b')
        expect([isListFull(one.health), isListFull(refused.health)]).toEqual([false, true])
        expect(isMaybeStale(one.health)).toBe(false)
    })
})
