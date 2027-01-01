import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { isCode } from '../lib/refusals'
import type { Role } from '../shared/viewer-role'
import { useMailCollections } from './use-mail-collections'

const LAST_OWNER =
    'Not changed. A mailbox must always have an owner. Make another person or group an owner first.'

async function explained(work: () => Promise<unknown>) {
    try {
        await work()
    } catch (error) {
        // The buttons show only to a person who may change members, so a refusal is the rule of the last owner
        if (isCode(error, 'rule_denied')) throw new UserError(LAST_OWNER)
        throw error
    }
}

export function useMemberMutations() {
    const { members } = useMailCollections()
    const setRole = (id: string, role: Role) =>
        atomic(() => {
            members.update(id, draft => {
                draft.role = role
            })
        }).when('settled')
    const changeRole = useMutation({
        mutationFn: ({ id, role }: { id: string; role: Role }) =>
            explained(() => setRole(id, role)),
    })
    const remove = useMutation({
        mutationFn: ({ id, role }: { id: string; role: Role }) =>
            explained(async () => {
                // The database deletes no owner row: first another role, which needs another owner. Two writes, because
                // one write of the two changes of a row sends only the delete
                if (role === 'owner') await setRole(id, 'member')
                await atomic(() => {
                    members.delete(id)
                }).when('settled')
            }),
    })
    return { changeRole, remove }
}
