import { expect, test } from 'vitest'
import schema from '../schema'
import { shape } from './shape'

const COLLECTIONS = { 'mail/arrivals': 'arrivals' } as const

test('the shape of the fields agrees with the schema', () => {
    for (const [address, name] of Object.entries(COLLECTIONS)) {
        const { fields } = schema.compiled.collections[name] ?? {}
        for (const [key, given] of Object.entries(shape[address]?.fields ?? {})) {
            const field = fields?.[key]
            const type = { bool: 'boolean' }[String(field?.type)] ?? field?.type
            const rule = field?.read === undefined ? {} : { hasReadRule: true }
            expect(given, key).toEqual({ type, ...rule })
        }
    }
    expect(Object.keys(shape)).toEqual(Object.keys(COLLECTIONS))
})
