import { FerrobaseError } from '@ferrobase/client'
import { describe, expect, it } from 'vitest'
import { removeMember } from './remove-member'

const run = (role: 'owner' | 'member', { isSelf = false, fails = '' } = {}) => {
    const steps: string[] = []
    const step = (name: string) => async () => {
        if (fails === name) throw new Error('refused')
        steps.push(name)
    }
    const done = removeMember({ role, isSelf, demote: step('demote'), remove: step('remove') })
    return { steps, done }
}

describe('removeMember', () => {
    it('gives an owner another role before the delete', async () => {
        const { steps, done } = run('owner')
        await done
        expect(steps).toEqual(['demote', 'remove'])
    })

    it('only deletes another row', async () => {
        const { steps, done } = run('member')
        await done
        expect(steps).toEqual(['remove'])
    })

    it('says that the person is a member when the delete of an owner fails', async () => {
        await expect(run('owner', { fails: 'remove' }).done).rejects.toMatchObject({
            name: 'UserError',
            message: 'This owner is now a member and is not removed. Try again.',
        })
        await expect(run('owner', { isSelf: true, fails: 'remove' }).done).rejects.toMatchObject({
            message: 'You are now a member of this mailbox and did not leave it. Try again.',
        })
    })

    it('gives on an error that does not say that the row is there', async () => {
        for (const code of ['unknown_outcome', 'offline', 'closed']) {
            const error = new FerrobaseError(code, 'x')
            const done = removeMember({
                role: 'owner',
                isSelf: false,
                demote: async () => {},
                remove: () => Promise.reject(error),
            })
            await expect(done).rejects.toBe(error)
        }
    })

    it('gives on the error of the first write, and of the delete of another row', async () => {
        await expect(run('owner', { fails: 'demote' }).done).rejects.toThrow('refused')
        await expect(run('member', { fails: 'remove' }).done).rejects.toThrow('refused')
    })
})
