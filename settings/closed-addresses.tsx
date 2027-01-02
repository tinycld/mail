import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { TextInput, useForm, useWatch, z, zodResolver } from '@tinycld/core/client/ui/form'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { ClosedAddressList } from '../components/ClosedAddressList'
import { ClosedNameNotice } from '../components/ClosedNameNotice'
import { GiveAddressDialog } from '../components/GiveAddressDialog'
import { type ClosedAddress, useClosedList } from '../hooks/use-closed-list'
import { useMailCollections } from '../hooks/use-mail-collections'
import { opensText } from '../lib/closed-text'

const searchSchema = z.object({ search: z.string().max(100, 'Use at most 100 characters') })

const Note = ({ text }: { text: string }) => (
    <Text className="text-sm text-muted-foreground">{text}</Text>
)

export default function ClosedAddresses() {
    const { isAdmin, isReady } = useCurrentRole()
    if (!isReady) return null
    if (!isAdmin) return <Note text="Only an admin or owner can open closed addresses." />
    return <ClosedScreen />
}

interface Opened {
    kind: 'open' | 'give'
    address: ClosedAddress
}

function useClosedScreen() {
    const { control } = useForm<z.infer<typeof searchSchema>>({
        resolver: zodResolver(searchSchema),
        defaultValues: { search: '' },
        mode: 'onChange',
    })
    const search = useWatch({ control, name: 'search' })
    const list = useClosedList(search)
    const [opened, setOpened] = useState<Opened | null>(null)
    return {
        control,
        list,
        opened,
        // A dialog goes when another admin opens the address
        isGone: !list.rows.some(row => row.id === opened?.address.id),
        openAgain: (address: ClosedAddress) => setOpened({ kind: 'open', address }),
        give: (address: ClosedAddress) => setOpened({ kind: 'give', address }),
        close: () => setOpened(null),
    }
}

function ClosedScreen() {
    const screen = useClosedScreen()
    return (
        // The frame of a settings screen of a package does not scroll
        <KeyboardScrollView contentContainerClassName="p-4">
            <View testID="closed-addresses" className="gap-3">
                <View className="flex-row items-center gap-2">
                    <Text className="min-w-0 flex-1 text-sm text-muted-foreground">
                        A removed address is closed: mail to it is refused.
                    </Text>
                    <HelpIcon topic="mail:mailboxes" />
                </View>
                <ClosedNameNotice />
                <TextInput
                    control={screen.control}
                    name="search"
                    label="Search closed addresses"
                    autoCapitalize="none"
                    autoCorrect={false}
                />
                <ListState list={screen.list} />
                <ClosedAddressList
                    addresses={screen.list.rows}
                    onOpenAgain={screen.openAgain}
                    onGive={screen.give}
                />
                <MoreButton list={screen.list} />
                <OpenedDialog
                    opened={screen.opened}
                    isGone={screen.isGone}
                    onClose={screen.close}
                />
            </View>
        </KeyboardScrollView>
    )
}

type List = ReturnType<typeof useClosedList>

function ListState({ list }: { list: List }) {
    if (list.isError) {
        return (
            <View className="gap-2">
                <Note text="The closed addresses did not load." />
                <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 self-start"
                    onPress={list.retry}
                >
                    <ButtonText>Try again</ButtonText>
                </Button>
            </View>
        )
    }
    if (!list.isReady || list.rows.length > 0) return null
    const text = list.isSearch ? 'No closed address starts with that.' : 'No closed address.'
    return <Note text={text} />
}

function MoreButton({ list }: { list: List }) {
    if (!list.hasMore) return null
    return (
        <Button
            variant="outline"
            size="sm"
            className="min-h-11 self-start"
            isDisabled={list.isLoadingMore}
            onPress={list.loadMore}
        >
            <ButtonText>Show more</ButtonText>
        </Button>
    )
}

interface DialogProps {
    address: ClosedAddress
    /** The address is no longer in the closed list. */
    isGone: boolean
    onClose: () => void
}

function OpenedDialog({
    opened,
    ...props
}: Omit<DialogProps, 'address'> & { opened: Opened | null }) {
    if (!opened) return null
    if (opened.kind === 'give') return <GiveAddressDialog address={opened.address} {...props} />
    return <OpenAgainDialog address={opened.address} {...props} />
}

function OpenAgainDialog({ address, isGone, onClose }: DialogProps) {
    const { addresses } = useMailCollections()
    const open = useMutation({
        // Only `closed`: the address stays in its mailbox, or with its group
        mutationFn: () =>
            atomic(() => {
                addresses.update(address.id, draft => {
                    draft.closed = false
                })
            }),
        onSettled: onClose,
    })
    // The own write takes the row from the list at once: the dialog stays until the server has it
    if (isGone && !open.isPending) return null
    return (
        <ConfirmDialog
            isOpen
            onClose={onClose}
            onConfirm={() => open.mutate()}
            title="Open address again"
            message={opensText(address, address.old)}
            confirmLabel="Open"
            isSubmitting={open.isPending}
        />
    )
}
