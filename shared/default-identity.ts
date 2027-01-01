// The one place for the rule of the address that a person sends from: the identity that the profile names, else the
// personal address of the oldest active domain.

interface Domain {
    id: string
    status: string
}

interface Address {
    id: string
    domain: string
}

interface Identity {
    id: string
    mailbox: string
    address: Address
}

interface Profile {
    inbox?: string | null
    default_identity?: string | null
}

// An id is a ULID, so the ids of domains sort by the time when each one was made
export function oldestActiveAddress<A extends Address>(
    addresses: readonly A[],
    domains: readonly Domain[]
): A | null {
    const active = new Set(domains.filter(d => d.status === 'active').map(d => d.id))
    const usable = addresses.filter(address => active.has(address.domain))
    const oldest = usable.toSorted(
        (a, b) => a.domain.localeCompare(b.domain) || a.id.localeCompare(b.id)
    )
    return oldest[0] ?? null
}

export function defaultIdentity<I extends Identity>(
    identities: readonly I[],
    profile: Profile | null | undefined,
    domains: readonly Domain[]
): I | null {
    const named = identities.find(identity => identity.id === profile?.default_identity)
    if (named && oldestActiveAddress([named.address], domains)) return named
    const personal = identities.filter(identity => identity.mailbox === profile?.inbox)
    const address = oldestActiveAddress(
        personal.map(identity => identity.address),
        domains
    )
    return personal.find(identity => identity.address === address) ?? null
}
