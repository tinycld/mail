import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { useShortcutScope } from '@tinycld/core/client/lib/shortcuts'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { ClosedNameNotice } from '../components/ClosedNameNotice'
import { CreateMailboxDialog } from '../components/CreateMailboxDialog'
import { MailboxDrawer } from '../components/MailboxDrawer'
import { MailboxList } from '../components/MailboxList'
import { useCanWriteMail } from '../hooks/use-can-write-mail'
import { useDomains } from '../hooks/use-domains'
import { useSharedMailboxes } from '../hooks/use-shared-mailboxes'
import { NEW_MAILBOX } from '../lib/shortcuts'

export default function SharedMailboxes() {
    const { isGuest, isReady } = useCurrentRole()
    if (!isReady) return null
    if (isGuest) {
        return <Text className="text-sm text-muted-foreground">Guests have no mailbox.</Text>
    }
    return <MailboxScreen />
}

function useMailboxScreen() {
    const { isAdmin } = useCurrentRole()
    const canWrite = useCanWriteMail()
    const list = useSharedMailboxes()
    const domains = useDomains()
    const [openedId, setOpenedId] = useState<string | null>(null)
    const [creations, setCreations] = useState(0)
    const [isCreating, setCreating] = useState(false)
    return {
        isAdmin,
        list,
        domains,
        canCreate: canWrite && isAdmin,
        // From the live rows: the drawer closes when the mailbox goes away
        opened: list.mailboxes.find(mailbox => mailbox.id === openedId),
        open: setOpenedId,
        closeDrawer: () => setOpenedId(null),
        isCreating,
        creations,
        startCreate: () => {
            setCreations(n => n + 1)
            setCreating(true)
        },
        endCreate: () => setCreating(false),
    }
}

function MailboxScreen() {
    const screen = useMailboxScreen()
    const scopeOwner = useShortcutScope('list')
    return (
        // The frame of a settings screen of a package does not scroll
        <KeyboardScrollView contentContainerClassName="p-4">
            <View testID="shared-mailboxes" className="gap-3">
                <View className="flex-row items-center gap-2">
                    <NewButton
                        isVisible={screen.canCreate && screen.domains.isReady}
                        scopeOwner={scopeOwner}
                        onPress={screen.startCreate}
                    />
                    <HelpIcon topic="mail:mailboxes" />
                </View>
                <ForAdmin isVisible={screen.isAdmin} />
                <MailboxList
                    mailboxes={screen.list.mailboxes}
                    isReady={screen.list.isReady}
                    isError={screen.list.isError}
                    onOpen={screen.open}
                />
                <NewMailbox
                    key={screen.creations}
                    isOpen={screen.isCreating && screen.canCreate}
                    domains={screen.domains.active}
                    onClose={screen.endCreate}
                />
                <MailboxDrawer mailbox={screen.opened} onClose={screen.closeDrawer} />
            </View>
        </KeyboardScrollView>
    )
}

function ForAdmin({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <ClosedNameNotice />
}

function NewButton({
    isVisible,
    scopeOwner,
    onPress,
}: {
    isVisible: boolean
    scopeOwner: ReturnType<typeof useShortcutScope>
    onPress: () => void
}) {
    if (!isVisible) return null
    return (
        <ShortcutButton
            label="New shared mailbox"
            shortcut={NEW_MAILBOX}
            scopeOwner={scopeOwner}
            size="sm"
            onPress={onPress}
        />
    )
}

function NewMailbox({
    isOpen,
    ...props
}: Parameters<typeof CreateMailboxDialog>[0] & { isOpen: boolean }) {
    if (!isOpen) return null
    return <CreateMailboxDialog {...props} />
}
