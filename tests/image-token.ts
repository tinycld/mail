// The token of the images of a message, as the screen gets it: it reads the HTML, then it asks.
import type { SignedInClient } from '@tinycld/core/server-test-helpers'

export async function imageTokenOf(client: SignedInClient, message: string) {
    const ask = async () => {
        await (await client.fetch(`/api/mailproto/messages/${message}/html`)).arrayBuffer()
        const answer = await client.connection.call('mail.imageToken', { message })
        return (answer as { token: string }).token
    }
    try {
        return await ask()
    } catch (error) {
        // G237: `mailproto` loses the store of the HTML when the message changes in that moment, so one more read stores
        // it
        if ((error as { reason?: string }).reason !== 'body_not_ready') throw error
        return ask()
    }
}
