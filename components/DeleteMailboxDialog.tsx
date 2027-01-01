import { useFerrobase } from '@ferrobase/client/react'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import {
    confirmTextSchema,
    TextInput,
    useForm,
    type z,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { Text } from 'react-native'
import type { SharedMailbox } from '../hooks/use-shared-mailboxes'
import { deleteRefusal } from '../shared/delete-limits'

type ConfirmValues = z.infer<ReturnType<typeof confirmTextSchema>>

const WARNING =
    'All mail of this mailbox is deleted for good, for all members. The mailbox goes away at once. The delete of its mail goes on in the background.'

interface DeleteProps {
    mailbox: SharedMailbox
    onClose: () => void
}

export function DeleteMailboxDialog(props: DeleteProps) {
    const refusal = deleteRefusal({ memberRows: props.mailbox.members.length })
    if (refusal) return <TooManyMembers text={refusal} onClose={props.onClose} />
    return <ConfirmDelete {...props} />
}

function TooManyMembers({ text, onClose }: { text: string; onClose: () => void }) {
    return (
        <Dialog isOpen onClose={onClose} title="Delete mailbox">
            <Dialog.Body>
                <Text className="text-sm text-foreground">{text}</Text>
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={onClose} label="Close" />
            </Dialog.Footer>
        </Dialog>
    )
}

function useDeleteMailbox({ mailbox, onClose }: DeleteProps) {
    const { connection } = useFerrobase()
    const { control, handleSubmit } = useForm<ConfirmValues>({
        resolver: zodResolver(confirmTextSchema(mailbox.name)),
        defaultValues: { confirm: '' },
    })
    // The server hides the mailbox at once, and a job of the server deletes its mail
    const remove = useMutation({
        mutationFn: ({ confirm }: ConfirmValues) =>
            connection.call('mail.deleteMailbox', { mailbox: mailbox.id, name: confirm }),
        onSuccess: onClose,
    })
    const submit = handleSubmit(values => {
        if (!remove.isPending) remove.mutate(values)
    })
    return { control, isBusy: remove.isPending, submit: () => void submit() }
}

function ConfirmDelete(props: DeleteProps) {
    const { control, isBusy, submit } = useDeleteMailbox(props)
    const close = () => {
        if (!isBusy) props.onClose()
    }
    return (
        <Dialog isOpen onClose={close} title="Delete mailbox">
            <Dialog.Body>
                <Text className="text-sm text-foreground">{WARNING}</Text>
                <TextInput
                    control={control}
                    name="confirm"
                    label={`Type ${props.mailbox.name} to confirm`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={submit}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Delete"
                    onPress={submit}
                    isDisabled={isBusy}
                    isDestructive
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
