import type { DynamicField } from '@tinycld/core/server/automation/registry'

/** `isKnownAddress` of core. */
export type AddressLookup = (userId: string, email: string) => Promise<boolean | null>

const isUnavailable = (error: unknown) =>
    error instanceof Error && 'code' in error && error.code === 'unavailable_here'

/** The test of conditions in the rule builder runs in a function, where core's lookup cannot read. */
async function answerOf(lookup: AddressLookup, userId: string, email: string) {
    try {
        return await lookup(userId, email)
    } catch (error) {
        if (isUnavailable(error)) return null
        throw error
    }
}

/**
 * "Sender is in my contacts", for the author of a personal rule. With no answer there is no field, and a condition on it
 * then matches neither way. A field with null would match "is false".
 */
export async function senderFields(
    lookup: AddressLookup,
    ownerId: string | null,
    address: unknown
): Promise<DynamicField[]> {
    if (ownerId === null || typeof address !== 'string' || address === '') return []
    const value = await answerOf(lookup, ownerId, address)
    if (value === null) return []
    return [
        { key: 'sender_in_contacts', label: 'Sender is in my contacts', type: 'boolean', value },
    ]
}
