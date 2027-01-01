// A test server with `mailproto` active and its SMTP listener on 127.0.0.1. Nothing of it reaches another machine: the DNS
// server knows no name, and the relay is a closed port.
import type { TestServer } from '@ferrobase/client/testing'
import { startNoDns } from './dns'

const LISTENERS = 'FERROBASE_LISTENERS_BIND'

export const settingsFor = (dnsServers: string) => ({
    'pkg.mailproto.hostname': 'mail.example.test',
    'pkg.mailproto.outbound': 'relay',
    'pkg.mailproto.relay.host': '127.0.0.1',
    'pkg.mailproto.relay.port': '1',
    'pkg.mailproto.dns.servers': dnsServers,
})

/**
 * For `test.use` of a spec, whose server gets no DNS server of its own: nothing listens on the port of the DNS server, so a
 * check of a name fails at once. The listener gets a free port on 127.0.0.1.
 */
export const E2E_MAIL_SERVER = {
    serverSettings: settingsFor('127.0.0.1:9'),
    serverEnv: { [LISTENERS]: 'mailproto.smtp=127.0.0.1:0/plain' },
}

export interface MailServer<Server extends TestServer> {
    server: Server
    /** The port of the SMTP listener on 127.0.0.1. */
    smtpPort: number
    /** The number of questions that the DNS server of the test got. */
    dnsQueries(): number
    stop(): Promise<void>
}

/**
 * `start` starts the test server with the settings that it gets. Start one server after the other, not two at one time:
 * the bind of the listener goes through the environment of this process.
 */
export async function startMailServer<Server extends TestServer>(
    start: (settings: Record<string, string>) => Promise<Server>
): Promise<MailServer<Server>> {
    const dns = await startNoDns()
    try {
        const server = await withListener(() => start(settingsFor(dns.address)))
        const smtp = server.listeners['mailproto.smtp']
        if (smtp === undefined) {
            await server.stop()
            throw new Error('the server has no listener mailproto.smtp: is mailproto active?')
        }
        return {
            server,
            smtpPort: smtp.port,
            dnsQueries: dns.queries,
            stop: () => server.stop().finally(dns.stop),
        }
    } catch (error) {
        await dns.stop()
        throw error
    }
}

/**
 * `startServer` has no option for a listener, and `--set` refuses the key, so the bind goes by the environment of this
 * process, which the server gets.
 */
async function withListener<T>(run: () => Promise<T>): Promise<T> {
    const before = process.env[LISTENERS]
    process.env[LISTENERS] = 'mailproto.smtp=127.0.0.1:0/plain'
    try {
        return await run()
    } finally {
        if (before === undefined) delete process.env[LISTENERS]
        else process.env[LISTENERS] = before
    }
}
