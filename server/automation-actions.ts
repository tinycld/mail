// What an action of a rule writes: the state of the message of an arrival. The state is shared by the members of the
// mailbox. It writes nothing when the state is as the rule wants it, so there is no second audit entry.
import type { ActionTx } from '@tinycld/core/server/automation/registry'

export type Folder = 'inbox' | 'archive' | 'junk' | 'trash'

export type StateChange = { folder: Folder } | { seen: true } | { flagged: true }

/** `gone`: the message is not there, or `tx` may not see it. */
export type Outcome = 'done' | 'gone'

/** `tx` has the rules of the author of the rule. */
export async function changeState(
    tx: Pick<ActionTx, 'find' | 'update'>,
    message: string,
    change: StateChange
): Promise<Outcome> {
    const [state] = await tx.find('mailproto/states', {
        where: { message: { _eq: message } },
        fields: ['mailbox', 'folder', 'seen', 'flagged'],
        limit: 1,
    })
    if (state === undefined) return 'gone'
    if ('folder' in change) {
        const [folder] = await tx.find('mailproto/folders', {
            where: { mailbox: { _eq: state.mailbox }, special: { _eq: change.folder } },
            fields: [],
            limit: 1,
        })
        if (folder === undefined) return 'gone'
        if (folder.id !== state.folder) {
            await tx.update('mailproto/states', state.id, { folder: folder.id })
        }
        return 'done'
    }
    const isSo = 'seen' in change ? state.seen : state.flagged
    if (!isSo) await tx.update('mailproto/states', state.id, change)
    return 'done'
}
