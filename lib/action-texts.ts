// The texts of an action that runs in parts. The counts are messages

export type ActionVerb = 'Moving' | 'Changing' | 'Undoing' | 'Deleting'

const count = (n: number) => n.toLocaleString('en-US')

export const progressText = (verb: ActionVerb, done: number, total: number) =>
    `${verb} ${count(done)} of ${count(total)}`

/** `maybe` messages were sent and got no answer: the server can have stored them. */
function lostText(changed: number, total: number, maybe: number) {
    if (maybe === total) {
        return `The connection was lost. The conversations of ${count(maybe)} messages may have changed.`
    }
    const rest = total - changed - maybe
    const left = rest > 0 ? ` ${count(rest)} did not change.` : ''
    return `The connection was lost. ${count(changed)} of ${count(total)} messages changed, and the conversations of ${count(maybe)} more may have changed.${left}`
}

export function partialText(changed: number, total: number, maybe = 0) {
    if (maybe > 0) return lostText(changed, total, maybe)
    if (changed === 0) return 'Your mail did not change. Try again.'
    return `${count(changed)} of ${count(total)} messages changed. ${count(total - changed)} did not change.`
}
