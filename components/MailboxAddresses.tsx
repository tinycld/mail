import { Button, ButtonIcon } from '@tinycld/core/client/ui/button'
import { X } from 'lucide-react-native'
import { Text, View } from 'react-native'
import type { SharedMailbox } from '../hooks/use-shared-mailboxes'

export type MailboxAddress = SharedMailbox['addresses'][number]

interface AddressesProps {
    addresses: MailboxAddress[]
    canManage: boolean
    onRemove: (address: MailboxAddress) => void
}

export function MailboxAddresses({ addresses, ...props }: AddressesProps) {
    if (addresses.length === 0) {
        return <Text className="text-sm text-muted-foreground">No address yet.</Text>
    }
    const rows = addresses.map(address => (
        <AddressRow key={address.id} address={address} {...props} />
    ))
    return <View className="gap-1">{rows}</View>
}

function AddressRow({
    address,
    canManage,
    onRemove,
}: Omit<AddressesProps, 'addresses'> & { address: MailboxAddress }) {
    // A `rule` address is of the domain setting: no person changes it
    const isManual = address.source === 'manual'
    return (
        <View
            testID={`mailbox-address-${address.email}`}
            className="min-h-11 flex-row items-center gap-2"
        >
            <Text className="min-w-0 flex-1 text-base text-foreground">{address.email}</Text>
            <RuleMark isVisible={!isManual} />
            <RemoveAddress
                isVisible={canManage && isManual}
                email={address.email}
                onPress={() => onRemove(address)}
            />
        </View>
    )
}

function RuleMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground">From the domain rule</Text>
}

function RemoveAddress({
    isVisible,
    email,
    onPress,
}: {
    isVisible: boolean
    email: string
    onPress: () => void
}) {
    if (!isVisible) return null
    return (
        <Button variant="ghost" size="sm" accessibilityLabel={`Remove ${email}`} onPress={onPress}>
            <ButtonIcon as={X} />
        </Button>
    )
}
