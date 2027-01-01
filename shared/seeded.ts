// The people of the drafts that the seed of mail makes, in the environments `test-drafts` and `test-drafts-many`, for
// the specs of drafts. They are test data, not secrets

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

/** The names of the shared mailboxes of the two pairs. */
export const SHARED = { team: 'Team drafts', left: 'Left drafts' }

export const numbered = (count: number, word: string) =>
    Array.from({ length: count }, (_, index) => `${word} ${index + 1}.`)
