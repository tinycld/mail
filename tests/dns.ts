// A DNS server on 127.0.0.1 that knows no name. `mailproto` checks SPF, DKIM and DMARC of a sender by DNS, and a test
// asks no DNS server outside of this machine.
import { createSocket } from 'node:dgram'

const HEADER_BYTES = 12
/** A response, with recursion, and the code "no such name". */
const NO_SUCH_NAME = 0x8183

export interface NoDns {
    /** `127.0.0.1:<port>`, the form of `pkg.mailproto.dns.servers`. */
    address: string
    /** The number of questions that the server got. */
    queries(): number
    stop(): Promise<void>
}

export async function startNoDns(port = 0): Promise<NoDns> {
    const socket = createSocket('udp4')
    let count = 0
    socket.on('message', (query, from) => {
        count += 1
        socket.send(answerTo(query), from.port, from.address)
    })
    // A port that is taken ends the start with its error
    await new Promise<void>((bound, refused) => {
        socket.once('error', refused)
        socket.bind(port, '127.0.0.1', () => {
            socket.off('error', refused)
            bound()
        })
    })
    return {
        address: `127.0.0.1:${socket.address().port}`,
        queries: () => count,
        stop: () => new Promise<void>(closed => socket.close(() => closed())),
    }
}

/** The header and the one question of `query`, with no record. */
function answerTo(query: Buffer): Buffer {
    let end = HEADER_BYTES
    while (query[end]) end += query[end] + 1
    // The zero byte of the name, then the type and the class
    const answer = Buffer.from(query.subarray(0, end + 5))
    answer.writeUInt16BE(NO_SUCH_NAME, 2)
    // One question, and no answer, authority or additional record
    answer.writeUInt16BE(1, 4)
    answer.fill(0, 6, HEADER_BYTES)
    return answer
}
