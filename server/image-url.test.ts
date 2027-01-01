import { expect, test } from 'vitest'
import { permitted } from './image-url'

test.each([
    ['http://example.test/a.png', 0, 'http://example.test/a.png'],
    ['https://example.test:443/a.png', 0, 'https://example.test/a.png'],
    ['http://example.test:8080/a.png', 8080, 'http://example.test:8080/a.png'],
    ['http://example.test:8080/a.png', 0, null],
    // `0` is "no extra port", not port 0
    ['http://example.test:0/a.png', 0, null],
    ['ftp://example.test/a.png', 0, null],
    ['http://a:b@example.test/a.png', 0, null],
    ['not a url', 0, null],
])('%s with the extra port %i', (url, extra, expected) => {
    expect(permitted(url, extra)).toBe(expected)
})

test('a relative location is read against the address that gave it', () => {
    expect(permitted('../b.png', 0, 'http://example.test/x/a.png')).toBe(
        'http://example.test/b.png'
    )
})
