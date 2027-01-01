import { usePkgAccess } from '@tinycld/core/client/lib/use-pkg-access'

/**
 * False for a person with the level `readonly`: no screen of this package offers such a person a write. The rules of
 * `mailproto` do not read the level, so only the screens keep it.
 */
export const useCanWriteMail = () => usePkgAccess('mail') === 'full'
