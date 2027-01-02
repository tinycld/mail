import { useTouchTarget } from '@tinycld/core/client/lib/use-touch-target'
import { formatRelativeDate } from '@tinycld/core/shared/lib/format-utils'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { AttachmentMark, StarMark, UnreadMark } from './RowMarks'
import { SelectBox } from './SelectBox'

export interface MailRowProps {
    who: string
    subject: string
    /** A hit of a search has its matched words marked. */
    snippet: ReactNode
    receivedAt: number
    isUnread: boolean
    isStarred: boolean
    hasAttachments: boolean
    /** The number of messages of the thread, shown when it is more than one. */
    messages: number
    /** The mailbox, in a list of more than one. */
    mailbox: string | null
    /** Who wrote a draft that is not an own one. */
    author?: string | null
    /** The folder of a hit of a search. */
    folder?: string | null
    onPress: () => void
    onLongPress?: () => void
    /** The box of the row, when the person can select it. */
    select?: { isChecked: boolean; toggle: () => void }
    /** The keys work on this row. */
    isFocused?: boolean
}

export function MailRow(row: MailRowProps) {
    const touchTarget = useTouchTarget()
    const weight = row.isUnread ? 'font-bold' : ''
    return (
        <View
            testID="mail-row"
            // In the dark theme, `border` has the color of an unread row, so such a row has the line of the page
            className={`flex-row items-center border-b ${row.isUnread ? 'border-background bg-unread-background' : 'border-border bg-background'}`}
        >
            <RowBox subject={row.subject} select={row.select} />
            <Pressable
                accessibilityRole="button"
                aria-current={row.isFocused || undefined}
                onPress={row.onPress}
                onLongPress={row.onLongPress}
                className={`min-w-0 flex-1 flex-row items-center gap-2 px-3 py-2 md:px-6 web:focus-visible:ring-2 web:focus-visible:ring-ring ${row.isFocused ? 'web:ring-2 web:ring-inset web:ring-ring' : ''} ${touchTarget}`}
            >
                <UnreadMark isVisible={row.isUnread} />
                <View className="min-w-0 flex-1 md:flex-row md:items-center md:gap-3">
                    <View className="min-w-0 flex-row items-center gap-1 md:w-48">
                        <Text
                            numberOfLines={1}
                            className={`shrink text-sm text-foreground ${weight}`}
                        >
                            {row.who}
                        </Text>
                        <Count messages={row.messages} />
                    </View>
                    <View className="min-w-0 flex-1 md:flex-row md:items-center md:gap-2">
                        <Text
                            testID="mail-subject"
                            numberOfLines={1}
                            className={`shrink text-sm text-foreground ${weight}`}
                        >
                            {row.subject || '(no subject)'}
                        </Text>
                        <Text
                            numberOfLines={1}
                            className="min-w-0 flex-1 text-sm text-muted-foreground"
                        >
                            {row.snippet}
                        </Text>
                    </View>
                </View>
                <MailboxChip name={row.mailbox} />
                <MailboxChip name={row.author ?? null} />
                <MailboxChip name={row.folder ?? null} />
                <StarMark isVisible={row.isStarred} />
                <AttachmentMark isVisible={row.hasAttachments} />
                <Text className="text-xs text-muted-foreground">
                    {formatRelativeDate(row.receivedAt)}
                </Text>
            </Pressable>
        </View>
    )
}

function RowBox({ subject, select }: Pick<MailRowProps, 'subject' | 'select'>) {
    if (!select) return null
    return (
        <SelectBox
            label={`Select ${subject || '(no subject)'}`}
            isChecked={select.isChecked}
            onPress={select.toggle}
        />
    )
}

function Count({ messages }: { messages: number }) {
    if (messages < 2) return null
    return <Text className="text-xs text-muted-foreground">{messages}</Text>
}

/** A mailbox or a person, at the end of a row. */
function MailboxChip({ name }: { name: string | null }) {
    if (name === null) return null
    return (
        <Text
            numberOfLines={1}
            className="max-w-24 rounded border border-border px-1.5 text-xs text-muted-foreground"
        >
            {name}
        </Text>
    )
}
