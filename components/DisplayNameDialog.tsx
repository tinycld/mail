import { useAuth } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput, useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import { useMailCollections } from '../hooks/use-mail-collections'
import type { OwnAddress } from '../hooks/use-own-email'

const nameSchema = z.object({
    display_name: z.string().trim().max(200, 'Use at most 200 characters'),
})
type NameValues = z.infer<typeof nameSchema>

interface DisplayNameProps {
    address: OwnAddress
    onClose: () => void
}

// A dialog of one open, so the form starts from the row of the open
function useDisplayName({ address, onClose }: DisplayNameProps) {
    const { user } = useAuth()
    const { identities } = useMailCollections()
    const form = useForm<NameValues>({
        resolver: zodResolver(nameSchema),
        defaultValues: { display_name: address.displayName ?? '' },
    })
    const record = useNewRecordId()
    const save = useMutation({
        mutationFn: async ({ display_name }: NameValues) => {
            const name = display_name || null
            if (address.identityId) {
                await atomic(() => {
                    identities.update(address.identityId, draft => {
                        draft.display_name = name
                    })
                }).when('settled')
                return
            }
            const values = {
                user: user.id,
                address: address.addressId,
                mailbox: address.mailbox,
                display_name: name,
            }
            await saveNewRecord(identities, record, {
                values,
                insert: id => identities.insert({ id, ...values }),
                change: (id, changed) =>
                    identities.update(id, draft => {
                        Object.assign(draft, changed)
                    }),
            })
        },
        onSuccess: onClose,
        onError: handleMutationErrorsWithForm({
            setError: form.setError,
            getValues: form.getValues,
            operation: 'mail.identity.name',
            collection: 'mailproto/identities',
        }),
    })
    const submit = form.handleSubmit(values => {
        if (!save.isPending) save.mutate(values)
    })
    return {
        control: form.control,
        isDirty: form.formState.isDirty,
        isBusy: save.isPending,
        submit: () => void submit(),
    }
}

export function DisplayNameDialog(props: DisplayNameProps) {
    const { control, isDirty, isBusy, submit } = useDisplayName(props)
    const close = () => {
        if (!isBusy) props.onClose()
    }
    return (
        <Dialog
            isOpen
            onClose={close}
            title="Name for this address"
            description={props.address.email}
            keepsDraft={isDirty}
        >
            <Dialog.Body>
                <TextInput
                    control={control}
                    name="display_name"
                    label="Name on the mail that you send"
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={submit}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Save"
                    onPress={submit}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
