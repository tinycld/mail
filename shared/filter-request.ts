// The live queries of a list of filters, with no word. The rights test runs the same queries
import { ferrobaseCollection } from '@ferrobase/client'
import { createCollection, eq, gte, type InitialQueryBuilder, inArray, lte } from '@tanstack/db'
import mailproto from './mailproto'
import type { SearchWhere } from './search-form'

type Connection = Parameters<typeof ferrobaseCollection>[0]['connection']

/** A collection of the messages or of the states, as a screen and a test have them. */
export const messagesOf = (connection: Connection) =>
    createCollection(
        ferrobaseCollection({ connection, package: 'mailproto', collection: mailproto.messages })
    )
export const statesOf = (connection: Connection) =>
    createCollection(
        ferrobaseCollection({ connection, package: 'mailproto', collection: mailproto.states })
    )

/** The newest state rows of folders, or the starred ones of mailboxes. */
export function statesRequest(
    q: InitialQueryBuilder,
    states: ReturnType<typeof statesOf>,
    {
        scope,
        isStarred,
        where,
        limit,
    }: { scope: string[]; isStarred: boolean; where: SearchWhere; limit: number }
) {
    const { after, before } = where
    let found = q
        .from({ state: states })
        .where(({ state }) => inArray(isStarred ? state.mailbox : state.folder, scope))
    if (isStarred) found = found.where(({ state }) => eq(state.flagged, true))
    if (after !== undefined) found = found.where(({ state }) => gte(state.received_at, after))
    if (before !== undefined) found = found.where(({ state }) => lte(state.received_at, before))
    return found
        .orderBy(({ state }) => state.received_at, 'desc')
        .orderBy(({ state }) => state.id, 'desc')
        .limit(limit)
}

/** The messages of `ids`, which a window of state rows gave, or the newest ones of the mailboxes. */
export function messagesRequest(
    q: InitialQueryBuilder,
    messages: ReturnType<typeof messagesOf>,
    {
        ids,
        mailboxes,
        where,
        limit,
    }: { ids: string[] | null; mailboxes: string[]; where: SearchWhere; limit: number }
) {
    const { after, before, hasFiles } = where
    const from = q.from({ message: messages })
    let found = ids
        ? from.where(({ message }) => inArray(message.id, ids))
        : from.where(({ message }) => inArray(message.mailbox, mailboxes))
    // With `ids`, this reads only their window: a state has no attachment flag
    if (hasFiles) found = found.where(({ message }) => eq(message.has_attachments, true))
    if (!ids && after !== undefined) {
        found = found.where(({ message }) => gte(message.received_at, after))
    }
    if (!ids && before !== undefined) {
        found = found.where(({ message }) => lte(message.received_at, before))
    }
    const ordered = found
        .orderBy(({ message }) => message.received_at, 'desc')
        .orderBy(({ message }) => message.id, 'desc')
    return ids ? ordered : ordered.limit(limit)
}
