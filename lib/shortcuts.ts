import type { ButtonShortcut } from '@tinycld/core/client/ui/shortcut-button'

const inList = (keys: string): ButtonShortcut => ({ keys, scope: 'list', group: 'Mail' })
const inDrawer = (keys: string): ButtonShortcut => ({ keys, scope: 'modal', group: 'Mail' })

export const NEW_MAILBOX = inList('n')
export const ADD_MEMBER = inDrawer('m')
export const ADD_ADDRESS = inDrawer('a')
export const RENAME = inDrawer('r')
export const LEAVE = inDrawer('l')
export const DELETE_MAILBOX = inDrawer('d')
export const ADD_ROW: ButtonShortcut = {
    keys: '$mod+Shift+m',
    scope: 'modal',
    allowInInputs: true,
    group: 'Mail',
}
