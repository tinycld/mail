import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import type { AddressRules } from '../lib/address-schema'
import { useDomains } from './use-domains'

/** What the forms know before the save. An address that exists is a refusal of the save. */
export function useAddressRules(): AddressRules {
    const { active, names } = useDomains()
    const { isAdmin } = useCurrentRole()
    return {
        isManager: isAdmin,
        domains: names,
        activeDomains: new Set(active.map(domain => domain.id)),
    }
}
