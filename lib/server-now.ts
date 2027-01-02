// A read of the server at this moment. A live query of the app can hold rows that a change has not reached yet, so each
// read here is a subscription of its own, which ends with its first rows

import type { Connection, Expr } from '@ferrobase/client'
import type { ServerNow } from './delete-forever'

/** With no network a subscription waits with no end. */
const READ_MS = 15_000

type Rows = Parameters<Parameters<Connection['subscribe']>[2]['onSnapshot']>[0]

function rowsNow(connection: Connection, collection: string, where: Expr) {
    return new Promise<Rows>((resolve, reject) => {
        let isDone = false
        let end = () => {}
        const finish = () => {
            isDone = true
            clearTimeout(timer)
            // After the call that gave the answer, which `end` can be a part of
            queueMicrotask(() => end())
        }
        const timer = setTimeout(() => {
            finish()
            reject(new Error('the server did not answer'))
        }, READ_MS)
        end = connection.subscribe(
            collection,
            { where },
            {
                onSnapshot(rows) {
                    if (isDone) return
                    finish()
                    resolve(rows)
                },
                onDelta() {},
                onInsert() {},
                onUpdate() {},
                onDelete() {},
                onError(error) {
                    if (isDone) return
                    finish()
                    reject(error)
                },
            }
        )
    })
}

export const serverNow = (connection: Connection): ServerNow => ({
    async foldersOf(ids) {
        const where: Expr = { in: [{ field: 'message' }, ids.map(value => ({ value }))] }
        const rows = await rowsNow(connection, 'mailproto/states', where)
        return new Map(rows.map(row => [String(row.message), String(row.folder)]))
    },
    async hasFolder(folder) {
        const where: Expr = { eq: [{ field: 'id' }, { value: folder }] }
        return (await rowsNow(connection, 'mailproto/folders', where)).length > 0
    },
})
