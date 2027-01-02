// `mailproto.ts` against the schema that the binary of the pin has. A pin that changes a field turns this red.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import mailproto from './mailproto'

const APP = resolve(import.meta.dirname, '../../..')
const BINARY = process.env.FERROBASE_BIN ?? resolve(APP, '../ferrobase/ferrobase')

type Fields = Record<string, Record<string, unknown>>

const pinned: { collections: Record<string, { fields: Fields; indexes?: unknown }> } = JSON.parse(
    execFileSync(BINARY, ['schema', 'print', '--app', APP, '--package', 'mailproto'], {
        encoding: 'utf8',
    })
)

// The write rules of a field are of `mailproto` only
const withoutWrite = (fields: Fields) =>
    Object.fromEntries(
        Object.entries(fields).map(([name, { write: _write, ...spec }]) => [name, spec])
    )

const ours = (name: string) =>
    withoutWrite(mailproto.compiled.collections[name]?.fields as unknown as Fields)

const theirs = (name: string) => withoutWrite(pinned.collections[name]?.fields ?? {})

// A screen writes and reads these, so each field is here
test.each([
    'domains',
    'mailboxes',
    'members',
    'addresses',
    'profiles',
    'identities',
    'folders',
    'threads',
    'thread_states',
    'states',
    'deliveries',
])('mailproto/%s has each field of the pin', name => {
    expect(ours(name)).toEqual(theirs(name))
})

test('the search index of mailproto/messages is that of the pin', () => {
    const { search } = pinned.collections.messages as unknown as { search: unknown }

    expect(mailproto.compiled.collections.messages?.search).toEqual(search)
})

// The client reads a join on `thread` by these
test('mailproto/thread_states has each index of the pin', () => {
    expect(mailproto.compiled.collections.thread_states?.indexes).toEqual(
        pinned.collections.thread_states?.indexes
    )
})

// A part of the fields is used
test.each(['messages'])('each field of mailproto/%s is as in the pin', name => {
    const all = theirs(name)
    const fields = ours(name)
    expect(Object.keys(fields).length).toBeGreaterThan(0)
    expect(fields).toEqual(
        Object.fromEntries(Object.keys(fields).map(field => [field, all[field]]))
    )
})
