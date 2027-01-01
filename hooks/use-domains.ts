import { useLiveQuery } from '@tanstack/react-db'
import { useMailCollections } from './use-mail-collections'

export function useDomains() {
    const { domains } = useMailCollections()
    const { data, isReady } = useLiveQuery({
        queryKey: ['mail-domains'],
        query: q => q.from({ domain: domains }),
    })
    const all = (data ?? []).toSorted((a, b) => a.id.localeCompare(b.id))
    const active = all.filter(domain => domain.status === 'active')
    return {
        domains: all,
        active,
        names: new Map(all.map(domain => [domain.id, domain.name])),
        isReady,
    }
}
