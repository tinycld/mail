import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { SelectInput, useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import { useMailCollections } from '../hooks/use-mail-collections'
import { principalColumns, usePrincipals } from '../hooks/use-principals'
import { asFieldError } from '../lib/refusals'
import { ROLE_OPTIONS } from '../lib/roles'

const memberSchema = z.object({
    principal: z.string().min(1, 'Choose a person or a group'),
    role: z.enum(['owner', 'member', 'reader']),
})
type MemberValues = z.infer<typeof memberSchema>

interface AddMemberProps {
    mailboxId: string
    /** `user:<id>` and `group:<id>` of the members: the database does not refuse a second row of one. */
    taken: ReadonlySet<string>
    onClose: () => void
}

function useAddMember({ mailboxId, onClose }: AddMemberProps) {
    const { members } = useMailCollections()
    const form = useForm<MemberValues>({
        resolver: zodResolver(memberSchema),
        defaultValues: { principal: '', role: 'member' },
    })
    const record = useNewRecordId()
    const add = useMutation({
        mutationFn: ({ principal, role }: MemberValues) => {
            const values = { mailbox: mailboxId, ...principalColumns(principal), role }
            return saveNewRecord(members, record, {
                values,
                insert: id => members.insert({ id, ...values }),
                change: (id, changed) =>
                    members.update(id, draft => {
                        Object.assign(draft, changed)
                    }),
            })
        },
        onSuccess: onClose,
        onError: error => {
            const showError = handleMutationErrorsWithForm({
                setError: form.setError,
                getValues: form.getValues,
                operation: 'mail.member.add',
            })
            showError(
                asFieldError(error, {
                    invalid_row: ['principal', 'This person or group does not exist now'],
                })
            )
        },
    })
    const submit = form.handleSubmit(values => {
        if (!add.isPending) add.mutate(values)
    })
    return { control: form.control, isBusy: add.isPending, submit: () => void submit() }
}

export function AddMemberDialog(props: AddMemberProps) {
    const { control, isBusy, submit } = useAddMember(props)
    const { options } = usePrincipals()
    const free = options.filter(option => !props.taken.has(option.value))
    const close = () => {
        if (!isBusy) props.onClose()
    }
    return (
        <Dialog isOpen onClose={close} title="Add member">
            <Dialog.Body>
                <SelectInput
                    control={control}
                    name="principal"
                    label="Person or group"
                    placeholder="Choose a person or a group"
                    options={free}
                    autoFocus
                />
                <SelectInput control={control} name="role" label="Role" options={ROLE_OPTIONS} />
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
