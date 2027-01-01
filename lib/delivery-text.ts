// The one state that the card of a sent message shows, from its rows for each recipient.

export interface DeliveryText {
    label: string
    isFailed: boolean
}

// The first state that a recipient has wins: a failure, else the recipient that is the least far
const STATES: [status: string, label: string, isFailed: boolean][] = [
    ['bounced', 'Bounced', true],
    ['complaint', 'Spam complaint', true],
    ['refused', 'Not sent', true],
    ['deferred', 'Delayed', false],
    ['queued', 'Sending', false],
    ['sent', 'Sent', false],
    ['delivered', 'Delivered', false],
]

export function deliveryText(rows: readonly { status: string }[]): DeliveryText | null {
    const statuses = new Set(rows.map(row => row.status))
    const found = STATES.find(([status]) => statuses.has(status))
    return found ? { label: found[1], isFailed: found[2] } : null
}
