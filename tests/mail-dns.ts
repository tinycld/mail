// A spec that gets mail by SMTP needs a DNS server that answers: the server checks the DMARC of each sender, and with no
// answer it refuses the mail for a time
import { type NoDns, startNoDns } from './dns'
import { E2E_MAIL_SERVER, settingsFor } from './mail-server'

// The server of a worker has its settings before any test runs, so the port is known before the DNS server is there.
// By the process, so that two workers and two runs on one machine do not take one port. Below 32768, where no system
// gives a port of its own choice
const PORT = 20_000 + (process.pid % 12_000)

/** For `test.use` of the spec. */
export const E2E_SMTP_SERVER = {
    serverSettings: settingsFor(`127.0.0.1:${PORT}`),
    serverEnv: E2E_MAIL_SERVER.serverEnv,
}

let dns: NoDns | undefined

export const startDns = async () => {
    dns = await startNoDns(PORT)
}

export const stopDns = async () => {
    await dns?.stop()
    dns = undefined
}
