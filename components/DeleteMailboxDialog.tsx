import { atomic, performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import {
    confirmTextSchema,
    TextInput,
    useForm,
    type z,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { Text } from 'react-native'
import { useMailCollections } from '../hooks/use-mail-collections'
import type { SharedMailbox } from '../hooks/use-shared-mailboxes'
import { deleteFailure } from '../lib/refusals'
import { deleteRefusal } from '../shared/delete-limits'

type ConfirmValues = z.infer<ReturnType<typeof confirmTextSchema>>

const WARNING = 'All mail of this mailbox is deleted for good, for all members.'

interface DeleteProps {
    mailbox: SharedMailbox
    onClose: () => void
}

export function DeleteMailboxDialog(props: DeleteProps) {
    const refusal = deleteRefusal({
        messages: props.mailbox.messageCount,
        memberRows: props.mailbox.members.length,
    })
    if (refusal) return <TooLarge text={refusal} onClose={props.onClose} />
    return <ConfirmDelete {...props} />
}

function TooLarge({ text, onClose }: { text: string; onClose: () => void }) {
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
    const { mailboxes } = useMailCollections()
    const { control, handleSubmit } = useForm<ConfirmValues>({
        resolver: zodResolver(confirmTextSchema(mailbox.name)),
        defaultValues: { confirm: '' },
    })
    const remove = useMutation({
        // The counts of the screen can be old: then the database refuses past its limits, and keeps the mailbox
        mutationFn: async () => {
            try {
                await performMutations(function* () {
                    yield atomic(() => {
                        mailboxes.delete(mailbox.id)
                    })
                })
            } catch (error) {
                throw deleteFailure(error)
            }
        },
        onSuccess: onClose,
    })
    const submit = handleSubmit(() => {
        if (!remove.isPending) remove.mutate()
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
