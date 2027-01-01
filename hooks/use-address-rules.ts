import { useLiveQuery } from '@tanstack/react-db'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import type { AddressRules } from '../lib/address-schema'
import { useDomains } from './use-domains'
import { useMailCollections } from './use-mail-collections'

/** What the forms know of the addresses. Each person of mail reads each address, so a duplicate shows before the save. */
export function useAddressRules(): AddressRules {
    const { addresses } = useMailCollections()
    const { active, names } = useDomains()
    const { isAdmin } = useCurrentRole()
    const { data } = useLiveQuery({
        queryKey: ['mail-all-addresses'],
        query: q => q.from({ address: addresses }),
    })
    return {
        isManager: isAdmin,
        domains: names,
        activeDomains: new Set(active.map(domain => domain.id)),
        taken: new Set((data ?? []).map(a => `${a.local_part}@${a.domain}`)),
    }
}
