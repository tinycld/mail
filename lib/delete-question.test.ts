// A double press of the confirm button comes before the screen draws again, which no spec can make sure of
import { expect, test } from 'vitest'
import { useMailDeleteStore } from '../stores/mail-delete-store'

test('a question is taken one time', () => {
    const pending = { kind: 'empty', mailbox: 'box', folder: 'trash', count: 1 } as const
    useMailDeleteStore.getState().ask(pending)

    expect(useMailDeleteStore.getState().take()).toEqual(pending)
    expect(useMailDeleteStore.getState().take()).toBeNull()
    expect(useMailDeleteStore.getState().pending).toBeNull()
})
