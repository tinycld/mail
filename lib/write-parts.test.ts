import { describe, expect, test } from 'vitest'
import { writeParts } from './write-parts'

const changes = (...sizes: [string, number][]) =>
    sizes.flatMap(([thread, size]) =>
        Array.from({ length: size }, (_, n) => ({
            id: `${thread}${n}`,
            thread,
            set: { seen: true },
            before: { seen: false },
        }))
    )

const shape = (parts: ReturnType<typeof writeParts>) =>
    parts.map(part => ({ threads: part.threads, rows: part.ids.size }))

describe('writeParts', () => {
    test('no change has no part', () => {
        expect(writeParts([], 5)).toEqual([])
    })

    test('rows up to the bound are one part', () => {
        expect(shape(writeParts(changes(['a', 2], ['b', 3]), 5))).toEqual([
            { threads: ['a', 'b'], rows: 5 },
        ])
    })

    test('a conversation never splits over two parts', () => {
        expect(shape(writeParts(changes(['a', 3], ['b', 3], ['c', 2]), 5))).toEqual([
            { threads: ['a'], rows: 3 },
            { threads: ['b', 'c'], rows: 5 },
        ])
    })

    test('rows of one conversation that are apart in the list stay in one part', () => {
        const mixed = [...changes(['a', 2]), ...changes(['b', 2]), ...changes(['a', 1])]
        mixed.forEach((change, n) => {
            change.id = String(n)
        })
        expect(shape(writeParts(mixed, 3))).toEqual([
            { threads: ['a'], rows: 3 },
            { threads: ['b'], rows: 2 },
        ])
    })
})
