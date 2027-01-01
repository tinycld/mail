import { atomic, performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { isCode } from '../lib/refusals'
import { removeMember } from '../lib/remove-member'
import type { Role } from '../shared/viewer-role'
import { useMailCollections } from './use-mail-collections'

const LAST_OWNER =
    'Not changed. A mailbox must always have an owner. Make another person or group an owner first.'

interface Change {
    id: string
    role: Role
    /** No other row of the mailbox has the role of an owner. */
    isLastOwner: boolean
}

async function explained(isLastOwner: boolean, work: () => Promise<unknown>) {
    try {
        await work()
    } catch (error) {
        if (!isCode(error, 'rule_denied')) throw error
        if (isLastOwner) throw new UserError(LAST_OWNER)
        throw new UserError('Not changed. You cannot change this member now.')
    }
}

export function useMemberMutations() {
    const { members } = useMailCollections()
    const setRole = (id: string, role: Role, isLastOwner: boolean) =>
        explained(isLastOwner, () =>
            performMutations(function* () {
                yield atomic(() => {
                    members.update(id, draft => {
                        draft.role = role
                    })
                })
            })
        )
    const changeRole = useMutation({
        mutationFn: ({ id, role, isLastOwner }: Change & { role: Role }) =>
            setRole(id, role, isLastOwner),
    })
    const remove = useMutation({
        mutationFn: ({ id, role, isLastOwner, isSelf }: Change & { isSelf: boolean }) =>
            removeMember({
                role,
                isSelf,
                demote: () => setRole(id, 'member', isLastOwner),
                remove: () =>
                    performMutations(function* () {
                        yield atomic(() => {
                            members.delete(id)
                        })
                    }),
            }),
    })
    return { changeRole, remove }
}
