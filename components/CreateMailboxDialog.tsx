import { newId } from '@ferrobase/client'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { Button, ButtonIcon } from '@tinycld/core/client/ui/button'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import {
    type Control,
    MultiSelectInput,
    SelectInput,
    TextInput,
    useFieldArray,
    useForm,
    useWatch,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { FieldError } from '@tinycld/core/client/ui/form/FieldError'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { X } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { useAddressRules } from '../hooks/use-address-rules'
import { useClosedAddresses } from '../hooks/use-closed-addresses'
import { useMailCollections } from '../hooks/use-mail-collections'
import { principalColumns, usePrincipals } from '../hooks/use-principals'
import { type CreateValues, createSchema } from '../lib/address-schema'
import { asFieldError, takenText } from '../lib/refusals'
import { ROLE_OPTIONS } from '../lib/roles'
import { ADD_ROW } from '../lib/shortcuts'
import { needsCreatorRow, withCreatorAsOwner } from '../shared/creator-owner'
import { MOST_MEMBERS_IN_A_CREATE } from '../shared/write-limits'

interface CreateProps {
    /** The active domains at the open: each one is chosen at the start. */
    domains: { id: string; name: string }[]
    onClose: () => void
}

function useCreateMailbox({ domains, onClose }: CreateProps) {
    const { user } = useAuth()
    const { mailboxes, members, addresses } = useMailCollections()
    const rules = useAddressRules()
    const form = useForm<CreateValues>({
        resolver: zodResolver(createSchema(rules, user.id)),
        defaultValues: {
            name: '',
            local_part: '',
            domains: domains.map(domain => domain.id),
            members: [],
        },
    })
    const record = useNewRecordId()
    const closed = useClosedAddresses()
    // The same rows at each try: after a lost answer the next save then finds them
    const [ids] = useState(() => ({
        creator: newId(),
        addresses: new Map(domains.map(domain => [domain.id, newId()])),
    }))
    const create = useMutation({
        mutationFn: async (values: CreateValues) => {
            const rowIdOf = new Map(values.members.map(member => [member.principal, member.rowId]))
            // A removed address keeps its row, which this save opens
            const reopened = new Set<string>()
            const held = await closed.read(values.local_part, values.domains)
            for (const removed of held.rows) {
                reopened.add(removed.id)
                ids.addresses.set(removed.domain, removed.id)
            }
            const stored = {
                kind: 'shared' as const,
                name: values.name,
                members: withCreatorAsOwner(values.members, user.id).map(member => ({
                    id: rowIdOf.get(member.principal) ?? ids.creator,
                    ...principalColumns(member.principal),
                    role: member.role,
                })),
                addresses: values.domains.map(domain => ({
                    id: ids.addresses.get(domain) ?? newId(),
                    local_part: values.local_part,
                    domain,
                })),
            }
            const save = saveNewRecord(mailboxes, record, {
                values: stored,
                rows: {
                    members: { collection: members, parent: 'mailbox', position: null },
                    addresses: { collection: addresses, parent: 'mailbox', position: null },
                },
                insert: id =>
                    atomic(() => {
                        mailboxes.insert({ id, kind: stored.kind, name: stored.name })
                        for (const row of stored.members) members.insert({ ...row, mailbox: id })
                        for (const row of stored.addresses) {
                            if (reopened.has(row.id)) closed.open(row.id, id)
                            else addresses.insert({ ...row, mailbox: id })
                        }
                    }),
                change: (id, changed) =>
                    mailboxes.update(id, draft => {
                        Object.assign(draft, changed)
                    }),
            })
            try {
                await save
            } finally {
                await held.release()
            }
        },
        onSuccess: onClose,
        onError: (error, values) => {
            const showError = handleMutationErrorsWithForm({
                setError: form.setError,
                getValues: form.getValues,
                operation: 'mail.mailbox.create',
            })
            const taken = takenText(
                values.local_part,
                values.domains.map(domain => rules.domains.get(domain) ?? '')
            )
            showError(asFieldError(error, { conflict: ['local_part', taken] }))
        },
    })
    const submit = form.handleSubmit(values => {
        if (!create.isPending) create.mutate(values)
    })
    // An error of the whole list has no field of its own. With an error in a row too, it is on the list, else in `root`.
    // A change of a row does not check the list again, so the count says if the error still holds
    const list = form.formState.errors.members
    const rows = useWatch({ control: form.control, name: 'members' })
    const isOverBound = withCreatorAsOwner(rows, user.id).length > MOST_MEMBERS_IN_A_CREATE
    return {
        control: form.control,
        listError: isOverBound ? (list?.root?.message ?? list?.message) : undefined,
        isDirty: form.formState.isDirty,
        isBusy: create.isPending,
        userId: user.id,
        submit: () => void submit(),
    }
}

/** Give it a new `key` for each open. */
export function CreateMailboxDialog(props: CreateProps) {
    const { control, listError, isDirty, isBusy, userId, submit } = useCreateMailbox(props)
    const close = () => {
        if (!isBusy) props.onClose()
    }
    const options = props.domains.map(domain => ({ value: domain.id, label: domain.name }))
    return (
        <Dialog isOpen onClose={close} title="New shared mailbox" keepsDraft={isDirty}>
            <Dialog.Body>
                <TextInput control={control} name="name" label="Name" autoFocus />
                <TextInput
                    control={control}
                    name="local_part"
                    label="Address before the @"
                    autoCapitalize="none"
                    autoCorrect={false}
                />
                <MultiSelectInput
                    control={control}
                    name="domains"
                    label="Domains"
                    options={options}
                    emptyText="There is no active domain."
                />
                <MemberRows control={control} />
                <CreatorNote control={control} userId={userId} />
            </Dialog.Body>
            <Dialog.Footer>
                {/* At the foot, which is in sight at each submit: the list has no field that could take the focus */}
                <View className="min-w-0 flex-1">
                    <FieldError message={listError} />
                </View>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Create"
                    onPress={submit}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}

function CreatorNote({ control, userId }: { control: Control<CreateValues>; userId: string }) {
    const members = useWatch({ control, name: 'members' })
    if (!needsCreatorRow(members, userId)) return null
    return (
        <Text className="text-sm text-muted-foreground">You become an owner of this mailbox.</Text>
    )
}

function MemberRows({ control }: { control: Control<CreateValues> }) {
    const { fields, append, remove } = useFieldArray({ control, name: 'members' })
    const { options } = usePrincipals()
    const rows = fields.map((field, index) => (
        <View key={field.id} className="flex-row items-end gap-2">
            <View className="min-w-0 flex-1">
                <SelectInput
                    control={control}
                    name={`members.${index}.principal`}
                    label={`Member ${index + 1}`}
                    placeholder="Choose a person or a group"
                    options={options}
                />
            </View>
            <View className="w-32">
                <SelectInput
                    control={control}
                    name={`members.${index}.role`}
                    label={`Role of member ${index + 1}`}
                    options={ROLE_OPTIONS}
                />
            </View>
            <Button
                variant="ghost"
                size="sm"
                accessibilityLabel={`Remove member ${index + 1} from the list`}
                onPress={() => remove(index)}
            >
                <ButtonIcon as={X} />
            </Button>
        </View>
    ))
    return (
        <View className="gap-3">
            {rows}
            <ShortcutButton
                label="Add a person or a group"
                shortcut={ADD_ROW}
                variant="outline"
                size="sm"
                className="self-start"
                onPress={() => append({ rowId: newId(), principal: '', role: 'member' })}
            />
        </View>
    )
}
