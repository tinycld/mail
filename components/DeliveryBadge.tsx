import { Text } from 'react-native'
import type { Delivery } from '../hooks/use-messages'
import { deliveryText } from '../lib/delivery-text'

/** The state of the delivery of a sent message, from its rows for each recipient. */
export function DeliveryBadge({ rows }: { rows: Delivery[] }) {
    const delivery = deliveryText(rows)
    if (!delivery) return null
    const color = delivery.isFailed ? 'text-danger' : 'text-muted-foreground'
    return (
        <Text className={`self-start rounded border border-border px-1.5 text-xs ${color}`}>
            {delivery.label}
        </Text>
    )
}
