// The trigger and the actions of Mail for the rules of core. A rule starts from a row of `mail/arrivals`, which a job
// writes, so no rule runs in the transaction of a delivery.
import { db, hooks, log, rpc } from 'ferrobase:server'
import { isKnownAddress } from '@tinycld/core/server/addressbook'
import {
    type ActionContext,
    type ActionParts,
    provideAutomation,
} from '@tinycld/core/server/automation/registry'
import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'
// By the package name: a relative import from server code makes a `shared/` file server only
import { isBadMail } from '@tinycld/mail/shared/verdict'
import { applyChange, type Folder, type StateChange } from './automation-actions'
import { logRuleChange, type RuleChange } from './automation-audit'
import { senderFields } from './automation-fields'
import { membersOf } from './automation-owners'
import { shape } from './shape'

const ARRIVALS = 'mail/arrivals'

/** The folder that the person chooses, and its special folder of `mailproto`. */
const FOLDERS: Readonly<Record<string, Folder>> = {
    archive: 'archive',
    trash: 'trash',
    spam: 'junk',
    inbox: 'inbox',
}

const definitions: AutomationDefinitions = {
    triggers: [
        {
            id: 'message-received',
            label: 'A message arrives',
            collection: ARRIVALS,
            on: 'create',
            fields: [
                'subject',
                { key: 'from_address', label: 'Sender' },
                { key: 'from_name', label: 'Sender name' },
                'has_attachments',
                { key: 'delivered_address', label: 'Received at address' },
            ],
            extraFields: [
                { key: 'sender_in_contacts', label: 'Sender is in my contacts', type: 'boolean' },
            ],
        },
    ],
    actions: [
        {
            id: 'move-to-folder',
            label: 'Move to folder',
            kind: 'native',
            params: [
                { key: 'folder', type: 'select', label: 'Folder', options: Object.keys(FOLDERS) },
            ],
        },
        { id: 'mark-as-read', label: 'Mark as read', kind: 'native' },
        { id: 'star-message', label: 'Star the message', kind: 'native' },
    ],
}

async function audit(entry: RuleChange) {
    const fields = ['kind', 'name', 'owner'] as const
    const mailbox = (id: string) => db.get('mailproto/mailboxes', id, { fields })
    try {
        await logRuleChange({ db, mailbox }, entry)
    } catch (error) {
        // The code only: the text of an error can have values of a record
        const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown'
        const about = { ruleId: entry.rule, code }
        log.error('mail.automation', 'no audit entry for a change of a rule', about)
        throw error
    }
}

const labelOf = (id: string) => definitions.actions?.find(each => each.id === id)?.label ?? id

async function apply(context: ActionContext, id: string, change: StateChange) {
    const { record, trigger, skip } = context
    if (record === null || trigger.collection !== ARRIVALS) {
        return skip('This action needs a message that arrived.')
    }
    // The id of an arrival is the id of its message
    await applyChange(context, record.id, labelOf(id), change, audit)
}

const moveToFolder: ActionParts = {
    async run(context) {
        const folder = FOLDERS[context.params.folder ?? '']
        if (folder === undefined) throw new Error('The folder of this rule is not correct.')
        await apply(context, 'move-to-folder', { folder })
    },
}

provideAutomation('mail', definitions, {
    server: { db, hooks, rpc },
    schema: shape,
    triggers: {
        'message-received': {
            accepts: record => !isBadMail(record.verdict),
            ownerFields: ['mailbox'],
            owners: (record, context) =>
                typeof record.mailbox === 'string' ? membersOf(context.db, record.mailbox) : [],
            fields: ({ ownerId, record }) =>
                senderFields(isKnownAddress, ownerId, record.from_address),
        },
    },
    actions: {
        'move-to-folder': moveToFolder,
        'mark-as-read': { run: context => apply(context, 'mark-as-read', { seen: true }) },
        'star-message': { run: context => apply(context, 'star-message', { flagged: true }) },
    },
    // No rule sends a mail because of automatic mail: two servers could answer each other with no end
    sendGuards: {
        [ARRIVALS]: record =>
            record.is_automatic ? 'This mail is automatic, so no email is sent.' : null,
    },
})
