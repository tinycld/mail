import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { DisplayNameDialog } from '../components/DisplayNameDialog'
import { useCanWriteMail } from '../hooks/use-can-write-mail'
import { type OwnAddress, useOwnEmail, useSetDefault } from '../hooks/use-own-email'

export default function MyEmail() {
    const { isGuest, isReady } = useCurrentRole()
    if (!isReady) return null
    if (isGuest) return <Note text="Guests do not get email addresses." />
    return <OwnAddresses />
}

const Note = ({ text }: { text: string }) => (
    <Text className="text-sm text-muted-foreground">{text}</Text>
)

function OwnAddresses() {
    const { rows, profileId, isReady } = useOwnEmail()
    const canWrite = useCanWriteMail()
    const setDefault = useSetDefault(profileId)
    const [named, setNamed] = useState<OwnAddress | null>(null)
    const items = rows.map(address => (
        <AddressRow
            key={address.addressId}
            address={address}
            canWrite={canWrite}
            onDefault={() => setDefault.mutate(address)}
            onName={() => setNamed(address)}
        />
    ))
    return (
        // The frame of a settings screen of a package does not scroll
        <KeyboardScrollView contentContainerClassName="gap-3 p-4">
            <View className="flex-row">
                <HelpIcon topic="mail:mailboxes" />
            </View>
            <NoAddress isVisible={isReady && rows.length === 0} />
            {items}
            <NameDialog address={canWrite ? named : null} onClose={() => setNamed(null)} />
        </KeyboardScrollView>
    )
}

function NoAddress({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Note text="You have no email address yet." />
}

function NameDialog({ address, onClose }: { address: OwnAddress | null; onClose: () => void }) {
    if (!address) return null
    return <DisplayNameDialog address={address} onClose={onClose} />
}

interface AddressRowProps {
    address: OwnAddress
    canWrite: boolean
    onDefault: () => void
    onName: () => void
}

function AddressRow({ address, canWrite, onDefault, onName }: AddressRowProps) {
    return (
        <View
            testID={`own-address-${address.email}`}
            className="gap-2 rounded-xl border border-border bg-surface px-3 py-2"
        >
            <View className="flex-row flex-wrap items-center gap-2">
                <Text className="text-base text-foreground">{address.email}</Text>
                <DefaultMark isVisible={address.isDefault} />
            </View>
            <DisplayName name={address.displayName} />
            <AddressActions
                isVisible={canWrite}
                address={address}
                onDefault={onDefault}
                onName={onName}
            />
        </View>
    )
}

function AddressActions({
    isVisible,
    address,
    onDefault,
    onName,
}: Omit<AddressRowProps, 'canWrite'> & { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="flex-row flex-wrap gap-2">
            <Button
                variant="outline"
                size="sm"
                accessibilityLabel={`Change the name for ${address.email}`}
                onPress={onName}
            >
                <ButtonText>Change name</ButtonText>
            </Button>
            <MakeDefault
                isVisible={address.canBeDefault}
                email={address.email}
                onPress={onDefault}
            />
        </View>
    )
}

function DefaultMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs font-semibold text-muted-foreground">Default</Text>
}

function DisplayName({ name }: { name: string | null }) {
    if (!name) return null
    return <Note text={name} />
}

function MakeDefault({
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
        <ServerActionButton
            variant="outline"
            size="sm"
            accessibilityLabel={`Set ${email} as the default`}
            onPress={onPress}
        >
            <ButtonText>Set as default</ButtonText>
        </ServerActionButton>
    )
}
