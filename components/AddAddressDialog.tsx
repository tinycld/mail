import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { atomic, performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { SelectInput, TextInput, useForm, zodResolver } from '@tinycld/core/client/ui/form'
import { useRef } from 'react'
import { useAddressRules } from '../hooks/use-address-rules'
import { useClosedAddresses } from '../hooks/use-closed-addresses'
import { useMailCollections } from '../hooks/use-mail-collections'
import { type AddressValues, addressSchema } from '../lib/address-schema'
import { asFieldError, takenText } from '../lib/refusals'

interface AddAddressProps {
    mailboxId: string
    domains: { id: string; name: string }[]
    onClose: () => void
}

const REFUSALS: Record<string, [string, string]> = {
    // Only the server knows the email names of the people
    rule_denied: [
        'local_part',
        'You cannot make this address. It can be the email name of a person. Only an admin can make it.',
    ],
    invalid_row: ['domain', 'This domain does not exist now'],
}

const ELSEWHERE: [string, string] = [
    'local_part',
    'This address was removed from another mailbox. Only an admin, or an owner of both mailboxes, can add it here.',
]

function useAddAddress({ mailboxId, domains, onClose }: AddAddressProps) {
    const { addresses } = useMailCollections()
    const rules = useAddressRules()
    const form = useForm<AddressValues>({
        resolver: zodResolver(addressSchema(rules)),
        defaultValues: { local_part: '', domain: domains[0]?.id ?? '' },
    })
    const record = useNewRecordId()
    const closed = useClosedAddresses()
    // True when the try found the address as a removed one of another mailbox
    const isElsewhere = useRef(false)
    const add = useMutation({
        mutationFn: async ({ local_part, domain }: AddressValues) => {
            const held = await closed.read(local_part, [domain])
            try {
                const [removed] = held.rows
                isElsewhere.current = removed !== undefined && removed.mailbox !== mailboxId
                if (removed) {
                    await performMutations(function* () {
                        yield atomic(() => closed.open(removed.id, mailboxId))
                    })
                    return
                }
                const values = { mailbox: mailboxId, local_part, domain }
                await saveNewRecord(addresses, record, {
                    values,
                    insert: id => addresses.insert({ id, ...values }),
                    change: (id, changed) =>
                        addresses.update(id, draft => {
                            Object.assign(draft, changed)
                        }),
                })
            } finally {
                await held.release()
            }
        },
        onSuccess: onClose,
        onError: (error, { local_part, domain }) => {
            const showError = handleMutationErrorsWithForm({
                setError: form.setError,
                getValues: form.getValues,
                operation: 'mail.address.add',
            })
            const taken = takenText(local_part, [rules.domains.get(domain) ?? ''])
            showError(
                asFieldError(error, {
                    ...REFUSALS,
                    ...(isElsewhere.current && { rule_denied: ELSEWHERE }),
                    conflict: ['local_part', taken],
                })
            )
        },
    })
    const submit = form.handleSubmit(values => {
        if (!add.isPending) add.mutate(values)
    })
    return {
        control: form.control,
        isDirty: form.formState.isDirty,
        isBusy: add.isPending,
        submit: () => void submit(),
    }
}

export function AddAddressDialog(props: AddAddressProps) {
    const { control, isDirty, isBusy, submit } = useAddAddress(props)
    const close = () => {
        if (!isBusy) props.onClose()
    }
    const options = props.domains.map(domain => ({ value: domain.id, label: domain.name }))
    return (
        <Dialog isOpen onClose={close} title="Add address" keepsDraft={isDirty}>
            <Dialog.Body>
                <TextInput
                    control={control}
                    name="local_part"
                    label="Address before the @"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={submit}
                />
                <SelectInput control={control} name="domain" label="Domain" options={options} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Add"
                    onPress={submit}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
