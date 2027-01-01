// The texts of an action that runs in parts. The counts are messages

export type ActionVerb = 'Moving' | 'Changing' | 'Undoing'

const count = (n: number) => n.toLocaleString('en-US')

export const progressText = (verb: ActionVerb, done: number, total: number) =>
    `${verb} ${count(done)} of ${count(total)}`

export function partialText(changed: number, total: number) {
    if (changed === 0) return 'Your mail did not change. Try again.'
    return `${count(changed)} of ${count(total)} messages changed. ${count(total - changed)} did not change.`
}
