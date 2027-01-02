import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { useShortcutScope } from '@tinycld/core/client/lib/shortcuts'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerCloseButton,
    DrawerContent,
    DrawerFooter,
    DrawerHeader,
} from '@tinycld/core/client/ui/drawer'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { X } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { useCanWriteMail } from '../hooks/use-can-write-mail'
import { useDomains } from '../hooks/use-domains'
import { useMailCollections } from '../hooks/use-mail-collections'
import { type MailboxMember, useMailboxMembers } from '../hooks/use-mailbox-members'
import { useMemberMutations } from '../hooks/use-member-mutations'
import type { SharedMailbox } from '../hooks/use-shared-mailboxes'
import { ADD_ADDRESS, ADD_MEMBER, DELETE_MAILBOX, LEAVE, RENAME } from '../lib/shortcuts'
import { AddAddressDialog } from './AddAddressDialog'
import { AddMemberDialog } from './AddMemberDialog'
import { DeleteMailboxDialog } from './DeleteMailboxDialog'
import { type MailboxAddress, MailboxAddresses } from './MailboxAddresses'
import { MailboxMembers } from './MailboxMembers'
import { RenameMailboxDialog } from './RenameMailboxDialog'

interface MailboxDrawerProps {
    /** The drawer is open while there is a mailbox. */
    mailbox: SharedMailbox | undefined
    onClose: () => void
}

export function MailboxDrawer({ mailbox, onClose }: MailboxDrawerProps) {
    return (
        <Drawer isOpen={mailbox !== undefined} onClose={onClose} anchor="right">
            <DrawerBackdrop hasOwnClose />
            <OpenedMailbox key={mailbox?.id} mailbox={mailbox} />
        </Drawer>
    )
}

type Opened =
    | { kind: 'member' | 'address' | 'rename' | 'delete' | 'leave' }
    | { kind: 'remove-member'; member: MailboxMember }
    | { kind: 'remove-address'; address: MailboxAddress }

function OpenedMailbox({ mailbox }: { mailbox: SharedMailbox | undefined }) {
    if (!mailbox) return null
    return <MailboxContent mailbox={mailbox} />
}

function MailboxContent({ mailbox }: { mailbox: SharedMailbox }) {
    const [opened, setOpened] = useState<Opened | null>(null)
    const { rows, isAdmin, canRename, canManage, ownRow, accessGroups } = useMailboxMembers(
        mailbox.id
    )
    const { changeRole, remove } = useMemberMutations()
    const scopeOwner = useShortcutScope('modal')
    const close = () => setOpened(null)
    const mutedColor = useThemeColor('muted-foreground')
    // The dialogs are inside the drawer, which draws above each sheet that is not
    return (
        <DrawerContent aria-label={mailbox.name}>
            <DrawerHeader className="items-start gap-3 pb-0">
                <Text className="min-w-0 flex-1 text-xl font-semibold text-foreground">
                    {mailbox.name}
                </Text>
                <DrawerCloseButton className="-mr-3 -mt-2 p-3 web:focus-visible:ring-2 web:focus-visible:ring-ring">
                    <X size={20} color={mutedColor} />
                </DrawerCloseButton>
            </DrawerHeader>
            <DrawerBody>
                <View className="gap-6">
                    <View className="gap-3">
                        <SectionTitle text="Members" />
                        <MailboxMembers
                            rows={rows}
                            canManage={canManage}
                            onRole={({ id, isLastOwner }, role) =>
                                changeRole.mutate({ id, role, isLastOwner })
                            }
                            onRemove={member => setOpened({ kind: 'remove-member', member })}
                        />
                        <SectionButton
                            isVisible={canManage}
                            label="Add member"
                            shortcut={ADD_MEMBER}
                            scopeOwner={scopeOwner}
                            onPress={() => setOpened({ kind: 'member' })}
                        />
                        <LeaveNote isAdmin={isAdmin} isMember={ownRow !== undefined} />
                        <GroupNote groups={accessGroups} />
                    </View>
                    <View className="gap-3">
                        <SectionTitle text="Addresses" />
                        <MailboxAddresses
                            addresses={mailbox.addresses}
                            canManage={canManage}
                            onRemove={address => setOpened({ kind: 'remove-address', address })}
                        />
                        <SectionButton
                            isVisible={canManage}
                            label="Add address"
                            shortcut={ADD_ADDRESS}
                            scopeOwner={scopeOwner}
                            onPress={() => setOpened({ kind: 'address' })}
                        />
                    </View>
                </View>
            </DrawerBody>
            <DrawerFooter className="flex-row flex-wrap justify-between border-t border-border sm:justify-between">
                <SectionButton
                    isVisible={canRename}
                    label="Rename"
                    shortcut={RENAME}
                    scopeOwner={scopeOwner}
                    onPress={() => setOpened({ kind: 'rename' })}
                />
                <SectionButton
                    isVisible={canRename && ownRow !== undefined}
                    label="Leave mailbox"
                    shortcut={LEAVE}
                    scopeOwner={scopeOwner}
                    onPress={() => setOpened({ kind: 'leave' })}
                />
                <SectionButton
                    isVisible={canRename}
                    label="Delete mailbox"
                    shortcut={DELETE_MAILBOX}
                    scopeOwner={scopeOwner}
                    onPress={() => setOpened({ kind: 'delete' })}
                />
            </DrawerFooter>
            <OpenedDialog
                opened={opened}
                mailbox={mailbox}
                members={rows}
                onClose={close}
                onRemove={({ id, role, isLastOwner, isSelf }) =>
                    remove.mutate({ id, role, isLastOwner, isSelf }, { onSettled: close })
                }
                isRemoving={remove.isPending}
                ownRow={ownRow}
            />
        </DrawerContent>
    )
}

const SectionTitle = ({ text }: { text: string }) => (
    <Text accessibilityRole="header" className="text-base font-semibold text-foreground">
        {text}
    </Text>
)

interface SectionButtonProps
    extends Pick<
        Parameters<typeof ShortcutButton>[0],
        'label' | 'shortcut' | 'scopeOwner' | 'onPress'
    > {
    isVisible: boolean
}

function SectionButton({ isVisible, ...props }: SectionButtonProps) {
    if (!isVisible) return null
    return <ShortcutButton {...props} variant="outline" size="sm" className="self-start" />
}

const Note = ({ text }: { text: string }) => (
    <Text className="text-sm text-muted-foreground">{text}</Text>
)

// G219: a person who is no admin cannot remove the own member row, so they ask another owner
function LeaveNote({ isAdmin, isMember }: { isAdmin: boolean; isMember: boolean }) {
    if (isAdmin || !isMember) return null
    return <Note text="To leave this mailbox, ask another owner to remove you." />
}

function GroupNote({ groups }: { groups: string[] }) {
    const [first, ...more] = groups
    if (!first) return null
    const text =
        more.length === 0
            ? `Your access comes from the group ${first}. An owner can remove the group.`
            : 'Your access comes from your groups. An owner can remove them.'
    return <Note text={text} />
}

interface OpenedDialogProps {
    opened: Opened | null
    mailbox: SharedMailbox
    members: MailboxMember[]
    ownRow: MailboxMember | undefined
    isRemoving: boolean
    onRemove: (member: MailboxMember) => void
    onClose: () => void
}

function OpenedDialog(props: OpenedDialogProps) {
    const { opened, mailbox, members, ownRow, onRemove, onClose, isRemoving } = props
    const { active } = useDomains()
    const canWrite = useCanWriteMail()
    // Each dialog writes, and one that is open goes when the level becomes `readonly`
    if (!opened || !canWrite) return null
    if (opened.kind === 'member') {
        const taken = new Set(
            members.map(m => (m.group_id ? `group:${m.group_id}` : `user:${m.user}`))
        )
        return <AddMemberDialog mailboxId={mailbox.id} taken={taken} onClose={onClose} />
    }
    if (opened.kind === 'address') {
        return <AddAddressDialog mailboxId={mailbox.id} domains={active} onClose={onClose} />
    }
    if (opened.kind === 'rename') {
        return <RenameMailboxDialog mailbox={mailbox} onClose={onClose} />
    }
    if (opened.kind === 'delete') {
        return <DeleteMailboxDialog mailbox={mailbox} onClose={onClose} />
    }
    if (opened.kind === 'remove-address') {
        return <RemoveAddressDialog address={opened.address} onClose={onClose} />
    }
    const isLeave = opened.kind === 'leave'
    const member = opened.kind === 'remove-member' ? opened.member : ownRow
    if (!member) return null
    return (
        <ConfirmDialog
            isOpen
            onClose={onClose}
            onConfirm={() => onRemove(member)}
            title={isLeave ? 'Leave mailbox' : 'Remove member'}
            message={
                isLeave
                    ? `Leave ${mailbox.name}? You then read no mail of this mailbox.`
                    : `Remove ${member.name} from ${mailbox.name}? The mail of this mailbox goes away for them.`
            }
            confirmLabel={isLeave ? 'Leave' : 'Remove'}
            isDestructive
            isSubmitting={isRemoving}
        />
    )
}

function RemoveAddressDialog({
    address,
    onClose,
}: {
    address: MailboxAddress
    onClose: () => void
}) {
    const { addresses } = useMailCollections()
    const remove = useMutation({
        // Closed, not deleted: its mail keeps the link to it, and a delete of a row with mail is refused
        mutationFn: () =>
            atomic(() => {
                addresses.update(address.id, draft => {
                    draft.closed = true
                })
            }),
        onSettled: onClose,
    })
    return (
        <ConfirmDialog
            isOpen
            onClose={onClose}
            onConfirm={() => remove.mutate()}
            title="Remove address"
            message={`Remove ${address.email}? Mail to this address is then refused.`}
            confirmLabel="Remove"
            isDestructive
            isSubmitting={remove.isPending}
        />
    )
}
