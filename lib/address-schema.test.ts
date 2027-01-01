import { describe, expect, it } from 'vitest'
import { type AddressRules, addressSchema, createSchema } from './address-schema'

const rules: AddressRules = {
    isManager: false,
    domains: new Map([
        ['on', 'example.test'],
        ['off', 'pending.example.test'],
    ]),
    activeDomains: new Set(['on']),
    taken: new Set(['team@on']),
}

const manager = { ...rules, isManager: true }

const errorsOf = (result: {
    success: boolean
    error?: { issues: { path: PropertyKey[]; message: string }[] }
}) => (result.error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`)

const address = (local_part: string, domain = 'on', with_ = rules) =>
    errorsOf(addressSchema(with_).safeParse({ local_part, domain }))

describe('addressSchema', () => {
    it('takes a free address in lower case', () => {
        const parsed = addressSchema(rules).parse({ local_part: ' Sales ', domain: 'on' })
        expect(parsed.local_part).toBe('sales')
    })

    it('refuses other characters and an empty text', () => {
        expect(address('a b')[0]).toMatch(/^local_part: Use only/)
        expect(address('a+b')[0]).toMatch(/^local_part: Use only/)
        expect(address('')).toContain('local_part: Enter an address')
    })

    it('refuses an address that exists', () => {
        expect(address('team')).toEqual(['local_part: team@example.test exists already'])
    })

    it('keeps the role names and the catch-all for an admin', () => {
        for (const local of ['*', 'postmaster', 'abuse']) {
            expect(address(local)).toEqual(['local_part: Only an admin can make this address'])
            expect(address(local, 'on', manager)).toEqual([])
        }
    })

    it('refuses a domain that is not active or not there', () => {
        expect(address('sales', 'off')).toEqual(['domain: This domain is not active'])
        expect(address('sales', 'gone')).toEqual(['domain: This domain does not exist'])
        expect(address('sales', '')).toEqual(['domain: Choose a domain'])
    })
})

describe('createSchema', () => {
    const values = {
        name: 'Sales',
        local_part: 'sales',
        domains: ['on'],
        members: [] as { rowId: string; principal: string; role: 'owner' | 'member' | 'reader' }[],
    }
    const row = (principal: string, role: 'owner' | 'member' = 'member') => ({
        rowId: principal,
        principal,
        role,
    })
    const errors = (changed: Partial<typeof values>) =>
        errorsOf(createSchema(manager, 'me').safeParse({ ...values, ...changed }))

    it('takes a mailbox with no member, whose maker becomes the owner', () => {
        expect(errors({})).toEqual([])
    })

    it('needs a name and a domain', () => {
        expect(errors({ name: ' ' })).toEqual(['name: Enter a name'])
        expect(errors({ domains: [] })).toEqual(['domains: Choose at least one domain'])
    })

    it('names the address that exists', () => {
        expect(errors({ local_part: 'team' })).toEqual([
            'local_part: team@example.test exists already',
        ])
    })

    it('needs a person or a group in each row, one time', () => {
        expect(errors({ members: [row('')] })).toEqual([
            'members.0.principal: Choose a person or a group',
        ])
        expect(errors({ members: [row('user:ann'), row('user:ann')] })).toEqual([
            'members.1.principal: This one is in the list already',
        ])
    })

    it('needs an owner when the maker takes another role', () => {
        expect(errors({ members: [row('user:me')] })).toEqual([
            'members.0.role: A mailbox needs an owner',
        ])
        expect(errors({ members: [row('user:me'), row('group:crew', 'owner')] })).toEqual([])
    })
})
