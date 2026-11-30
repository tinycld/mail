import type { Recipient, VerificationDetails } from '@tinycld/app-generated/mail-api'
import type {
    MailAddresses as GenMailAddresses,
    MailDomains as GenMailDomains,
    MailFolderCounts as GenMailFolderCounts,
    MailIdentities as GenMailIdentities,
    MailImapMailboxState as GenMailImapMailboxState,
    MailMailboxAliases as GenMailMailboxAliases,
    MailMailboxes as GenMailMailboxes,
    MailMailboxMembers as GenMailMailboxMembers,
    MailMessages as GenMailMessages,
    MailThreadState as GenMailThreadState,
    MailThreads as GenMailThreads,
    Groups,
    Schema,
    Users,
} from '@tinycld/core/types/pbSchema'

// The generated pbSchema interfaces are the source of truth for collection
// fields, but PocketBase JSON columns carry no shape information and emit
// `any`. Each interface here derives from its generated counterpart and
// overrides only the JSON fields with their real shapes — taken from the
// generated payload contract (@tinycld/app-generated/mail-api) where one
// exists. Collections without JSON fields are plain re-exports, so a
// migration-driven field change flows through on the next install instead of
// silently drifting from a hand-written copy.

// The provider's own id for this domain plus the verification answer it last
// gave, stamped with when. Kept for reporting; the row's *_verified columns are
// what render this domain's UI. Keyed by provider so a second one needs no
// migration.
export interface ProviderDomainMetadata {
    postmark?: {
        domain_id?: number
        checked_at?: string
        enrolled?: boolean
        spf_verified?: boolean
        dkim_verified?: boolean
        return_path_verified?: boolean
    }
}

export interface MailDomains
    extends Omit<GenMailDomains, 'verification_details' | 'provider_domain_metadata'> {
    verification_details: VerificationDetails | null
    provider_domain_metadata: ProviderDomainMetadata | null
}

export type MailMailboxes = GenMailMailboxes
export type MailMailboxMembers = GenMailMailboxMembers
export type MailMailboxAliases = GenMailMailboxAliases
export type MailAddresses = GenMailAddresses
export type MailIdentities = GenMailIdentities
export type MailThreadState = GenMailThreadState
export type MailImapMailboxState = GenMailImapMailboxState

export interface MailThreads extends Omit<GenMailThreads, 'participants'> {
    participants: Recipient[]
}

export interface MailMessages
    extends Omit<
        GenMailMessages,
        | 'recipients_to'
        | 'recipients_cc'
        | 'recipients_bcc'
        | 'cid_map'
        | 'attachment_thumbnail_map'
        | 'attachment_names'
    > {
    recipients_to: Recipient[]
    recipients_cc: Recipient[]
    recipients_bcc: Recipient[]
    cid_map: Record<string, string> | null
    attachment_thumbnail_map: Record<string, string> | null
    attachment_names: Record<string, string> | null
}

// inbox_by_address: per address id, the personal inbox's unread and total
// threads (server/folder_counts.go). Null on a row written before the column.
export interface MailFolderCounts extends Omit<GenMailFolderCounts, 'inbox_by_address'> {
    inbox_by_address: Record<string, { unread: number; total: number }> | null
}

// classifications is core's collection; the message-classified trigger watches
// it, so the automation definitions need its entry to type-check.
export type MailSchema = Pick<Schema, 'classifications'> & {
    mail_domains: {
        type: MailDomains
        relations: {
            coverage_groups: Groups
        }
    }
    mail_mailboxes: {
        type: MailMailboxes
        relations: {
            domain: MailDomains
        }
    }
    mail_mailbox_members: {
        type: MailMailboxMembers
        relations: {
            mailbox: MailMailboxes
            user: Users
            group: Groups
        }
    }
    mail_mailbox_aliases: {
        type: MailMailboxAliases
        relations: {
            mailbox: MailMailboxes
        }
    }
    mail_addresses: {
        type: MailAddresses
        relations: {
            domain: MailDomains
            mailbox: MailMailboxes
            via_group: Groups
            group: Groups
        }
    }
    mail_identities: {
        type: MailIdentities
        relations: {
            user: Users
            inbox: MailMailboxes
            default_from: MailAddresses
            hidden_address_views: MailAddresses
        }
    }
    mail_threads: {
        type: MailThreads
        relations: {
            mailbox: MailMailboxes
        }
    }
    mail_messages: {
        type: MailMessages
        relations: {
            thread: MailThreads
            alias: MailMailboxAliases
            delivered_to: MailAddresses
            sent_from: MailAddresses
        }
    }
    mail_thread_state: {
        type: MailThreadState
        relations: {
            thread: MailThreads
            user: Users
        }
    }
    mail_imap_mailbox_state: {
        type: MailImapMailboxState
        relations: {
            mailbox: MailMailboxes
        }
    }
    mail_folder_counts: {
        type: MailFolderCounts
        relations: {
            user: Users
            mailbox: MailMailboxes
        }
    }
}
