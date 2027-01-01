import type { Role } from '../shared/viewer-role'

export const ROLE_LABELS: Record<Role, string> = {
    owner: 'Owner',
    member: 'Member',
    reader: 'Reader',
}

export const ROLES: readonly Role[] = ['owner', 'member', 'reader']

export const ROLE_OPTIONS = ROLES.map(value => ({ value, label: ROLE_LABELS[value] }))
