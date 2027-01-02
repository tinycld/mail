import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { useClosedAddresses } from '../hooks/use-closed-addresses'
import { type ClosedName, useClosedNames } from '../hooks/use-closed-names'
import { opensText } from '../lib/closed-text'

/** For an admin: each person whose email name is a closed address, and the way to give it to them. */
export function ClosedNameNotice() {
    const found = useClosedNames()
    const [asked, setAsked] = useState<ClosedName | null>(null)
    const cards = found.map(name => (
        <NameCard key={keyOf(name)} name={name} onGive={() => setAsked(name)} />
    ))
    // The question goes when another admin opens the address
    const isGone = !found.some(name => asked !== null && keyOf(name) === keyOf(asked))
    return (
        <View className="gap-2">
            {cards}
            <GiveToPerson name={asked} isGone={isGone} onClose={() => setAsked(null)} />
        </View>
    )
}

const keyOf = (name: ClosedName) => `${name.id} ${name.person}`

function NameCard({ name, onGive }: { name: ClosedName; onGive: () => void }) {
    return (
        <View
            testID={`closed-for-${name.email}`}
            className="gap-2 rounded-xl border border-border bg-surface px-3 py-2"
        >
            <Text className="text-sm text-foreground">
                {name.person} did not get {name.email}: this address is closed.
            </Text>
            <Button
                variant="outline"
                size="sm"
                className="min-h-11 self-start"
                accessibilityLabel={`Give ${name.email} to ${name.person}`}
                onPress={onGive}
            >
                <ButtonText>Give address</ButtonText>
            </Button>
        </View>
    )
}

function GiveToPerson({
    name,
    isGone,
    onClose,
}: {
    name: ClosedName | null
    isGone: boolean
    onClose: () => void
}) {
    const closed = useClosedAddresses()
    const give = useMutation({
        mutationFn: ({ id, inbox }: ClosedName) => atomic(() => closed.open(id, inbox)),
        onSettled: onClose,
    })
    // The own write takes the card away at once: the dialog stays until the server has the address
    if (!name || (isGone && !give.isPending)) return null
    return (
        <ConfirmDialog
            isOpen
            onClose={onClose}
            onConfirm={() => give.mutate(name)}
            title="Give address"
            message={opensText(name, { kind: 'person', name: name.person })}
            confirmLabel="Give"
            isSubmitting={give.isPending}
        />
    )
}
