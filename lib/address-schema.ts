// The rules of the forms that make an address and a shared mailbox. The database has the same refusals and stays the
// authority; these catch the common cases before the save. It does not refuse a domain that is not active, and it keeps
// the email names of the people from an owner who is no admin: only the server can know these.
import { z } from '@tinycld/core/client/ui/form'
import { withCreatorAsOwner } from '../shared/creator-owner'

export interface AddressRules {
    isManager: boolean
    /** The name of each domain by its id. */
    domains: ReadonlyMap<string, string>
    activeDomains: ReadonlySet<string>
    /** `<local part>@<domain id>` of each address that exists. */
    taken: ReadonlySet<string>
}

const RESERVED = new Set(['*', 'postmaster', 'abuse'])

const localPart = z
    .string()
    .trim()
    .toLowerCase()
    .min(1, 'Enter an address')
    .max(64, 'Use at most 64 characters')
    .regex(/^(\*|[a-z0-9._-]*)$/, 'Use only letters, numbers, dots, hyphens and underscores')

type Issue = { field: 'local_part' | 'domain'; message: string }

function addressIssue(rules: AddressRules, local: string, domain: string): Issue | null {
    if (!domain) return { field: 'domain', message: 'Choose a domain' }
    const name = rules.domains.get(domain)
    if (name === undefined) return { field: 'domain', message: 'This domain does not exist' }
    if (!rules.activeDomains.has(domain)) {
        return { field: 'domain', message: 'This domain is not active' }
    }
    if (RESERVED.has(local) && !rules.isManager) {
        return { field: 'local_part', message: 'Only an admin can make this address' }
    }
    if (rules.taken.has(`${local}@${domain}`)) {
        return { field: 'local_part', message: `${local}@${name} exists already` }
    }
    return null
}

export function addressSchema(rules: AddressRules) {
    return z.object({ local_part: localPart, domain: z.string() }).superRefine((value, ctx) => {
        const issue = addressIssue(rules, value.local_part, value.domain)
        if (issue) ctx.addIssue({ code: 'custom', path: [issue.field], message: issue.message })
    })
}

export type AddressValues = z.infer<ReturnType<typeof addressSchema>>

const memberRow = z.object({
    /** The id of the member row that the save makes: the same at each try. */
    rowId: z.string(),
    /** `user:<id>` or `group:<id>`. */
    principal: z.string().min(1, 'Choose a person or a group'),
    role: z.enum(['owner', 'member', 'reader']),
})

export function createSchema(rules: AddressRules, userId: string) {
    return z
        .object({
            name: z.string().trim().min(1, 'Enter a name').max(200, 'Use at most 200 characters'),
            local_part: localPart,
            domains: z.array(z.string()).min(1, 'Choose at least one domain'),
            members: z.array(memberRow),
        })
        .superRefine((value, ctx) => {
            // One message for the address: the first domain that refuses it
            const issue = value.domains
                .map(domain => addressIssue(rules, value.local_part, domain))
                .find(found => found !== null)
            if (issue) {
                const path = issue.field === 'domain' ? 'domains' : 'local_part'
                ctx.addIssue({ code: 'custom', path: [path], message: issue.message })
            }
            value.members.forEach(({ principal }, index) => {
                const first = value.members.findIndex(row => row.principal === principal)
                if (!principal || first === index) return
                ctx.addIssue({
                    code: 'custom',
                    path: ['members', index, 'principal'],
                    message: 'This one is in the list already',
                })
            })
            const all = withCreatorAsOwner(value.members, userId)
            if (all.some(member => member.role === 'owner')) return
            // Only when the list has the maker with another role
            const own = value.members.findIndex(row => row.principal === `user:${userId}`)
            ctx.addIssue({
                code: 'custom',
                path: ['members', own, 'role'],
                message: 'A mailbox needs an owner',
            })
        })
}

export type CreateValues = z.infer<ReturnType<typeof createSchema>>
