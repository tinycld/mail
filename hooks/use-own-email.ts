import { newId } from '@ferrobase/client'
import { and, eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { defaultIdentity } from '../shared/default-identity'
import { useDomains } from './use-domains'
import { useMailCollections } from './use-mail-collections'

/** The addresses of the own personal mailbox, each with the identity that sends from it, if one is there. */
export function useOwnEmail() {
    const { user } = useAuth()
    const { profiles, identities, addresses } = useMailCollections()
    const { domains, names, isReady: areDomainsReady } = useDomains()
    const { data: ownProfiles, isReady: isProfileReady } = useLiveQuery({
        queryKey: ['mail-own-profile', user.id],
        query: q => q.from({ p: profiles }).where(({ p }) => eq(p.user, user.id)),
    })
    const profile = ownProfiles?.[0]
    const inbox = profile?.inbox
    const { data: ownAddresses } = useLiveQuery({
        queryKey: ['mail-own-addresses', inbox ?? ''],
        query: q =>
            inbox
                ? q
                      .from({ a: addresses })
                      .where(({ a }) => and(eq(a.mailbox, inbox), eq(a.closed, false)))
                : null,
    })
    const { data: ownIdentities } = useLiveQuery({
        queryKey: ['mail-own-identities', user.id],
        query: q =>
            q
                .from({ i: identities })
                .where(({ i }) => eq(i.user, user.id))
                .select(({ i }) => ({
                    id: i.id,
                    mailbox: i.mailbox,
                    displayName: i.display_name,
                    addressRow: materialize(
                        q
                            .from({ a: addresses })
                            .where(({ a }) => eq(a.id, i.address))
                            .findOne()
                    ),
                })),
    })
    const known = (ownIdentities ?? []).flatMap(({ addressRow, ...identity }) =>
        addressRow && !addressRow.closed ? [{ ...identity, address: addressRow }] : []
    )
    // Each personal address stands for its identity, also before one is there
    const candidates = (ownAddresses ?? []).map(address => {
        const identity = known.find(found => found.address.id === address.id)
        return {
            id: identity?.id ?? '',
            mailbox: address.mailbox ?? '',
            address,
            displayName: identity?.displayName ?? null,
        }
    })
    const chosen = defaultIdentity(candidates, profile, domains)
    const active = new Set(domains.filter(d => d.status === 'active').map(d => d.id))
    const rows = candidates
        .map(candidate => ({
            identityId: candidate.id,
            addressId: candidate.address.id,
            mailbox: candidate.mailbox,
            email: `${candidate.address.local_part}@${names.get(candidate.address.domain) ?? ''}`,
            displayName: candidate.displayName,
            isDefault: candidate === chosen,
            canBeDefault: candidate !== chosen && active.has(candidate.address.domain),
        }))
        .toSorted((a, b) => a.email.localeCompare(b.email))
    return { rows, profileId: profile?.id, isReady: isProfileReady && areDomainsReady }
}

export type OwnAddress = ReturnType<typeof useOwnEmail>['rows'][number]

export function useSetDefault(profileId: string | undefined) {
    const { user } = useAuth()
    const { profiles, identities } = useMailCollections()
    return useMutation({
        mutationFn: ({ identityId, addressId, mailbox }: OwnAddress) =>
            atomic(() => {
                const id = identityId || newId()
                if (!identityId) {
                    identities.insert({ id, user: user.id, address: addressId, mailbox })
                }
                if (!profileId) return
                profiles.update(profileId, draft => {
                    draft.default_identity = id
                })
            }),
    })
}
