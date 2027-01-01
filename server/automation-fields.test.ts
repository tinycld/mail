// "Sender is in my contacts". This workspace has no package with an address book, so the lookup is a fake here.
import { expect, test, vi } from 'vitest'
import { senderFields } from './automation-fields'

const field = (value: boolean) => [
    { key: 'sender_in_contacts', label: 'Sender is in my contacts', type: 'boolean', value },
]

test.each([true, false])('a known answer %s is the value of the field', async known => {
    const lookup = vi.fn(async () => known)

    expect(await senderFields(lookup, 'u1', 'ann@example.test')).toEqual(field(known))
    expect(lookup).toHaveBeenCalledWith('u1', 'ann@example.test')
})

// A condition on a field that is not there matches neither way. With a null value, "is false" would match
test('no answer gives no field', async () => {
    expect(await senderFields(async () => null, 'u1', 'ann@example.test')).toEqual([])
})

test('a rule of the organization and a mail with no sender ask nothing', async () => {
    const lookup = vi.fn(async () => true)

    expect(await senderFields(lookup, null, 'ann@example.test')).toEqual([])
    expect(await senderFields(lookup, 'u1', null)).toEqual([])
    expect(lookup).not.toHaveBeenCalled()
})

// The test of conditions in the rule builder runs in a function, where the lookup cannot read
test('a lookup that is not available there gives no field', async () => {
    const unavailable = Object.assign(new Error('no'), { code: 'unavailable_here' })
    const lookup = async () => {
        throw unavailable
    }

    expect(await senderFields(lookup, 'u1', 'ann@example.test')).toEqual([])
})

test('another error of the lookup stays', async () => {
    const lookup = async () => {
        throw new Error('broken')
    }

    await expect(senderFields(lookup, 'u1', 'ann@example.test')).rejects.toThrow('broken')
})
