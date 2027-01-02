// A delete between the read of the new messages and the transaction of the send is a moment that no test can make sure
// of on a server
import { expect, test } from 'vitest'
import { withoutDeleted } from './notice-messages'

/** A transaction in which these messages are there. */
const with_ = (...there: string[]) => ({
    find: async (_: string, query: { where: { id: { _in: string[] } } }) =>
        query.where.id._in.filter(id => there.includes(id)).map(id => ({ id })),
})

const notice = (user: string, ...ids: string[]) => ({
    users: [user],
    messages: ids.map(id => ({ id })),
})

test('a notice keeps only the messages that are there, and goes with none', async () => {
    const notices = [notice('ann', 'a', 'b'), notice('ben', 'b'), notice('cleo', 'a')]

    expect(await withoutDeleted(with_('a'), notices)).toEqual([
        notice('ann', 'a'),
        notice('cleo', 'a'),
    ])
})

test('asks in parts of at most 100', async () => {
    const ids = Array.from({ length: 101 }, (_, at) => `m${at}`)

    expect(await withoutDeleted(with_(...ids), [notice('ann', ...ids)])).toEqual([
        notice('ann', ...ids),
    ])
})
