// The verdicts of `mailproto` for a mail that no rule acts on
const BAD: ReadonlySet<string> = new Set(['junk', 'virus'])

export const isBadMail = (verdict: unknown) => typeof verdict === 'string' && BAD.has(verdict)
