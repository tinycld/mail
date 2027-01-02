import { expect, test } from 'vitest'
import { isBadMail } from './verdict'

test.each([
    ['junk', true],
    ['virus', true],
    ['clean', false],
    ['suspicious', false],
    ['', false],
    [null, false],
])('the verdict %s is bad mail: %s', (verdict, isBad) => {
    expect(isBadMail(verdict)).toBe(isBad)
})
