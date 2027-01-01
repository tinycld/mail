// The harness gives no log of a server, so the server is a script that writes it to a file. Only Vitest loads this file.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export function serverLog() {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-mail-'))
    const file = join(directory, 'server.log')
    const read = () => readFileSync(file, 'utf8')

    /**
     * Runs `start`, which starts a server whose log then goes to the file. The database of the server is below
     * `directory`. `level` is a value of `RUST_LOG`.
     */
    async function capture<T>(start: () => Promise<T>, level?: string): Promise<T> {
        const before = process.env.FERROBASE_BIN
        const temporary = process.env.TMPDIR
        const real = before ?? resolve(import.meta.dirname, '../../../../ferrobase/ferrobase')
        const program = join(directory, 'ferrobase')
        const variables = level ? `RUST_LOG=${level} ` : ''
        writeFileSync(program, `#!/bin/sh\n${variables}exec "${real}" "$@" 2>>"${file}"\n`)
        chmodSync(program, 0o755)
        process.env.FERROBASE_BIN = program
        try {
            process.env.TMPDIR = directory
            return await start()
        } catch (error) {
            // The reason of a failed start is in the log only
            throw new Error(`${String(error)}\n${read().slice(-4000)}`)
        } finally {
            if (temporary === undefined) delete process.env.TMPDIR
            else process.env.TMPDIR = temporary
            if (before === undefined) delete process.env.FERROBASE_BIN
            else process.env.FERROBASE_BIN = before
        }
    }

    return {
        directory,
        capture,
        read,
        remove: () => rmSync(directory, { recursive: true, force: true }),
    }
}
