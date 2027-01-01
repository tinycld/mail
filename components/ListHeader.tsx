import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { pressedA11y } from '@tinycld/core/client/lib/a11y-state'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import { OpenSidebarButton } from './OpenSidebarButton'

interface ListHeaderProps {
    title: string
    /** The mailbox of the view, when the person has more than one. */
    mailbox: string | null
    unread: { isOn: boolean; toggle: () => void } | null
}

export function ListHeader({ title, mailbox, unread }: ListHeaderProps) {
    const isPhone = useBreakpoint() === 'mobile'
    return (
        <View className="flex-row flex-wrap items-center justify-between gap-2 px-3 py-3 md:px-6">
            <View className="min-w-0 flex-row items-center gap-2">
                <OpenSidebarButton isVisible={isPhone} />
                <PageHeading className="text-xl font-bold text-foreground md:text-2xl">
                    {title}
                </PageHeading>
                <MailboxName name={mailbox} />
                <HelpIcon topic="mail:folders" size={18} />
            </View>
            <UnreadToggle unread={unread} />
        </View>
    )
}

function MailboxName({ name }: { name: string | null }) {
    if (name === null) return null
    return (
        <Text numberOfLines={1} className="shrink text-sm text-muted-foreground">
            {name}
        </Text>
    )
}

function UnreadToggle({ unread }: { unread: ListHeaderProps['unread'] }) {
    if (!unread) return null
    return (
        <Button
            variant={unread.isOn ? 'default' : 'outline'}
            size="sm"
            {...pressedA11y(unread.isOn)}
            onPress={unread.toggle}
        >
            <ButtonText>Unread only</ButtonText>
        </Button>
    )
}
