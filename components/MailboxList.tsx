import { Pressable, Text, View } from 'react-native'
import type { SharedMailbox } from '../hooks/use-shared-mailboxes'

const count = (n: number) => (n === 1 ? '1 member' : `${n} members`)

interface MailboxListProps {
    mailboxes: SharedMailbox[]
    isReady: boolean
    isError: boolean
    onOpen: (id: string) => void
}

export function MailboxList({ mailboxes, isReady, isError, onOpen }: MailboxListProps) {
    if (isError) return <Note text="The shared mailboxes did not load." />
    if (!isReady) return null
    if (mailboxes.length === 0) return <Note text="You are a member of no shared mailbox." />
    const rows = mailboxes.map(mailbox => (
        <MailboxRow key={mailbox.id} mailbox={mailbox} onOpen={onOpen} />
    ))
    return <View className="gap-2">{rows}</View>
}

const Note = ({ text }: { text: string }) => (
    <Text className="text-sm text-muted-foreground">{text}</Text>
)

function MailboxRow({ mailbox, onOpen }: { mailbox: SharedMailbox; onOpen: (id: string) => void }) {
    const emails = mailbox.addresses.map(address => address.email).join(', ')
    return (
        <Pressable
            testID={`mailbox-row-${mailbox.name}`}
            accessibilityRole="button"
            onPress={() => onOpen(mailbox.id)}
            className="min-h-14 justify-center rounded-xl border border-border bg-surface px-3 py-2 web:focus-visible:ring-2 web:focus-visible:ring-ring"
        >
            <Text className="text-base text-foreground">{mailbox.name}</Text>
            <Text className="text-sm text-muted-foreground">{emails}</Text>
            <Text className="text-sm text-muted-foreground">{count(mailbox.members.length)}</Text>
        </Pressable>
    )
}
