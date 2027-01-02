import { describe, expect, test } from 'vitest'
import { rowText } from './row-text'

describe('rowText', () => {
    test('the subject of the newest message and the names of the senders', () => {
        const row = {
            latest_subject: 'Re: Long talk',
            senders: [
                { address: 'ann@example.test', name: 'Ann Lee' },
                { address: 'bo@example.test', name: '' },
                { address: 'cy@example.test' },
            ],
        }
        expect(rowText(row)).toEqual({
            subject: 'Re: Long talk',
            sender: 'Ann Lee, bo@example.test, cy@example.test',
        })
    })

    test('a thread row that has no value yet, and a value that is no list of senders', () => {
        expect(rowText({})).toEqual({ subject: '', sender: '' })
        expect(rowText({ senders: 'ann' })).toEqual({ subject: '', sender: '' })
    })
})
