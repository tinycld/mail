// The people that the seed of mail makes, in the environments `test-drafts`, `test-drafts-many`, `test-actions` and
// `test-long-list`, for the specs of drafts, of large actions and of a long list. They are test data, not secrets

export const SEEDED_PASSWORD = 'TestUser1234!'

export interface SeededPerson {
    email: string
    name: string
}

const person = (key: string, name: string): SeededPerson => ({
    email: `drafts-${key}@example.test`,
    name,
})

/** One person, or one pair, for each test, so no test changes the rows of another. */
export const DRAFTERS = {
    pages: person('pages', 'Paging Drafter'),
    large: person('large', 'Large Drafter'),
    open: person('open', 'Open Drafter'),
    reader: person('reader', 'Team Reader'),
    writer: person('writer', 'Pat Writer'),
    stayer: person('stayer', 'Stayer Reader'),
    leaver: person('leaver', 'Gone Writer'),
}

/**
 * The person of the environment `test-actions`, whose inbox has more conversations than one write of an action takes. A
 * conversation is never in two parts, so the first part holds all but the last one.
 */
export const ACTOR = person('actions', 'Many Actions')
export const TALKS = { count: 19, messages: 48 }

/**
 * The person of the environment `test-long-list`: one conversation of `LONG_TALK.messages`, and older ones that only a
 * read to the end of the list finds.
 */
export const LISTER = person('long-list', 'Long Lister')
export const LONG_TALK = { subject: 'Long talk', messages: 1000, older: 3 }

/**
 * In the environment `test-long-list` too: `TIED_MAILS` mails of one time. A read of the list gets all of them, which is
 * more threads than a filter of the server takes values.
 */
export const TIED = person('tied', 'Tied Times')
export const TIED_MAILS = 105

/** The names of the shared mailboxes of the two pairs. */
export const SHARED = { team: 'Team drafts', left: 'Left drafts' }

export const numbered = (count: number, word: string) =>
    Array.from({ length: count }, (_, index) => `${word} ${index + 1}.`)
