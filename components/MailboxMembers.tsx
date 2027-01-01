import { Avatar } from '@tinycld/core/client/components/Avatar'
import { Button, ButtonIcon } from '@tinycld/core/client/ui/button'
import { PickMenu } from '@tinycld/core/client/ui/pick-menu'
import { X } from 'lucide-react-native'
import { Text, View } from 'react-native'
import type { MailboxMember } from '../hooks/use-mailbox-members'
import { ROLE_LABELS, ROLES } from '../lib/roles'
import type { Role } from '../shared/viewer-role'

interface MembersProps {
    rows: MailboxMember[]
    canManage: boolean
    onRole: (member: MailboxMember, role: Role) => void
    onRemove: (member: MailboxMember) => void
}

export function MailboxMembers({ rows, ...props }: MembersProps) {
    const items = rows.map(member => <MemberRow key={member.id} member={member} {...props} />)
    return <View className="gap-2">{items}</View>
}

type MemberRowProps = Omit<MembersProps, 'rows'> & { member: MailboxMember }

function MemberRow({ member, canManage, onRole, onRemove }: MemberRowProps) {
    const canChange = canManage && !member.isLocked
    return (
        <View
            testID={`mailbox-member-${member.key}`}
            className="min-h-14 flex-row items-center gap-3"
        >
            <View aria-hidden>
                <Avatar
                    user={{ name: member.name, id: member.user ?? member.group_id ?? '' }}
                    size={28}
                />
            </View>
            <View className="min-w-0 flex-1">
                <Text className="text-base text-foreground" numberOfLines={1}>
                    {member.name}
                </Text>
                <MemberDetail member={member} />
            </View>
            <RoleControl member={member} canManage={canChange} onRole={onRole} />
            <RemoveButton
                member={member}
                // A person leaves with "Leave mailbox", which only an admin can do for the own row
                isVisible={canChange && !member.isSelf}
                onRemove={onRemove}
            />
        </View>
    )
}

function MemberDetail({ member }: { member: MailboxMember }) {
    const detail = member.isGroup ? 'Group' : member.email
    if (!detail) return null
    return (
        <Text className="text-sm text-muted-foreground" numberOfLines={1}>
            {detail}
        </Text>
    )
}

function RoleControl({
    member,
    canManage,
    onRole,
}: Pick<MemberRowProps, 'member' | 'canManage' | 'onRole'>) {
    const label = ROLE_LABELS[member.role]
    if (!canManage) return <Text className="text-sm text-muted-foreground">{label}</Text>
    const items = ROLES.map(role => ({
        id: role,
        label: ROLE_LABELS[role],
        isSelected: role === member.role,
        onSelect: () => onRole(member, role),
    }))
    return (
        <PickMenu
            label={label}
            purpose={`Role of ${member.key}`}
            items={items}
            testID={`mailbox-role-${member.id}`}
        />
    )
}

function RemoveButton({
    member,
    isVisible,
    onRemove,
}: {
    member: MailboxMember
    isVisible: boolean
    onRemove: (member: MailboxMember) => void
}) {
    if (!isVisible) return null
    return (
        <Button
            variant="ghost"
            size="sm"
            accessibilityLabel={`Remove ${member.key}`}
            onPress={() => onRemove(member)}
        >
            <ButtonIcon as={X} />
        </Button>
    )
}
