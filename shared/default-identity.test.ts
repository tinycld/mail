import { describe, expect, it } from 'vitest'
import { defaultIdentity, oldestActiveAddress } from './default-identity'

const domains = [
    { id: '01A', status: 'failing' },
    { id: '01B', status: 'active' },
    { id: '01C', status: 'active' },
]

const identity = (id: string, mailbox: string, domain: string) => ({
    id,
    mailbox,
    address: { id: `address-${id}`, domain },
})

const newer = identity('newer', 'own', '01C')
const older = identity('older', 'own', '01B')
const broken = identity('broken', 'own', '01A')
const team = identity('team', 'team', '01B')

const profile = (default_identity: string | null) => ({ inbox: 'own', default_identity })

describe('defaultIdentity', () => {
    it('is the one that the profile names', () => {
        expect(defaultIdentity([older, newer], profile('newer'), domains)).toBe(newer)
        expect(defaultIdentity([older, team], profile('team'), domains)).toBe(team)
    })

    it('is else the personal one of the oldest active domain', () => {
        expect(defaultIdentity([team, newer, older], profile(null), domains)).toBe(older)
    })

    it('leaves out a named one whose domain is not active', () => {
        expect(defaultIdentity([broken, newer], profile('broken'), domains)).toBe(newer)
    })

    it('is null with no personal identity on an active domain', () => {
        expect(defaultIdentity([broken, team], profile(null), domains)).toBeNull()
        expect(defaultIdentity([], profile(null), domains)).toBeNull()
        expect(defaultIdentity([older], undefined, domains)).toBeNull()
    })
})

describe('oldestActiveAddress', () => {
    it('is the address of the oldest active domain', () => {
        const addresses = [broken, newer, older].map(({ address }) => address)
        expect(oldestActiveAddress(addresses, domains)).toBe(older.address)
        expect(oldestActiveAddress([broken.address], domains)).toBeNull()
    })
})
