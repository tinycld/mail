import { usePkgAccess } from '@tinycld/core/client/lib/use-pkg-access'

/**
 * False for a person with the level `readonly`: no screen of this package offers such a person a write, and the server
 * refuses each one (`server/guards.ts`).
 */
export const useCanWriteMail = () => usePkgAccess('mail') === 'full'
