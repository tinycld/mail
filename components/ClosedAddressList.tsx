import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import type { ClosedAddress } from '../hooks/use-closed-list'
import { wasText } from '../lib/closed-text'

interface ListProps {
    addresses: ClosedAddress[]
    onOpenAgain: (address: ClosedAddress) => void
    onGive: (address: ClosedAddress) => void
}

export function ClosedAddressList({ addresses, ...actions }: ListProps) {
    const cards = addresses.map(address => (
        <ClosedCard key={address.id} address={address} {...actions} />
    ))
    return <View className="gap-2">{cards}</View>
}

function ClosedCard({
    address,
    onOpenAgain,
    onGive,
}: Omit<ListProps, 'addresses'> & { address: ClosedAddress }) {
    const email = `${address.localPart}@${address.domain}`
    return (
        <View
            testID={`closed-address-${email}`}
            className="gap-2 rounded-xl border border-border bg-surface px-3 py-2"
        >
            <View>
                <Text className="text-base text-foreground">{email}</Text>
                <Text className="text-sm text-muted-foreground">{wasText(address.old)}</Text>
            </View>
            <View className="flex-row flex-wrap gap-2">
                <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    accessibilityLabel={`Open ${email} again`}
                    onPress={() => onOpenAgain(address)}
                >
                    <ButtonText>Open again</ButtonText>
                </Button>
                <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    accessibilityLabel={`Give ${email} to another mailbox`}
                    onPress={() => onGive(address)}
                >
                    <ButtonText>Give to another mailbox</ButtonText>
                </Button>
            </View>
        </View>
    )
}
