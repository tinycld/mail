import { expect, test } from 'vitest'
import { deliveryText } from './delivery-text'

const to = (...statuses: string[]) => statuses.map(status => ({ status }))

test('no row of a delivery gives no badge', () => {
    expect(deliveryText([])).toBeNull()
})

test('a failure of one recipient wins over each good state', () => {
    expect(deliveryText(to('delivered', 'bounced'))).toEqual({ label: 'Bounced', isFailed: true })
    expect(deliveryText(to('sent', 'complaint'))).toMatchObject({ label: 'Spam complaint' })
    expect(deliveryText(to('queued', 'refused'))).toMatchObject({ label: 'Not sent' })
})

test('else the recipient that is the least far gives the state', () => {
    expect(deliveryText(to('delivered', 'deferred'))).toEqual({
        label: 'Delayed',
        isFailed: false,
    })
    expect(deliveryText(to('delivered', 'queued'))).toMatchObject({ label: 'Sending' })
    expect(deliveryText(to('delivered', 'sent'))).toMatchObject({ label: 'Sent' })
    expect(deliveryText(to('delivered', 'delivered'))).toMatchObject({ label: 'Delivered' })
})
