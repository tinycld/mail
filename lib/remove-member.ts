import { isSessionEnd, isUnreached } from '@tinycld/core/client/lib/errors'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { isCode } from './refusals'

const isUnanswered = (error: unknown) =>
    isCode(error, 'unknown_outcome') || isUnreached(error) || isSessionEnd(error)

interface Removal {
    role: 'owner' | 'member' | 'reader'
    isSelf: boolean
    /** Gives the row the role `member`. */
    demote: () => Promise<unknown>
    remove: () => Promise<unknown>
}

/**
 * The database deletes no owner row, so an owner gets another role first. These are two writes: in one `atomic` of the
 * client, the delete of a row replaces its update. When the second one fails, the text says what is true then.
 */
export async function removeMember({ role, isSelf, demote, remove }: Removal) {
    if (role !== 'owner') {
        await remove()
        return
    }
    await demote()
    try {
        await remove()
    } catch (error) {
        // With no answer of the server the row can be gone, so only a refusal says that it is there
        if (isUnanswered(error)) throw error
        const text = isSelf
            ? 'You are now a member of this mailbox and did not leave it. Try again.'
            : 'This owner is now a member and is not removed. Try again.'
        throw new UserError(text, { cause: error })
    }
}
