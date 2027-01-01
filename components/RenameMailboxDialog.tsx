import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { TextInput, z } from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { useMailCollections } from '../hooks/use-mail-collections'
import type { SharedMailbox } from '../hooks/use-shared-mailboxes'

const nameSchema = z.object({
    name: z.string().trim().min(1, 'Enter a name').max(200, 'Use at most 200 characters'),
})
type NameValues = z.infer<typeof nameSchema>

interface RenameProps {
    mailbox: SharedMailbox
    onClose: () => void
}

function useRename({ mailbox, onClose }: RenameProps) {
    const { mailboxes } = useMailCollections()
    const live = useLiveForm<NameValues>({
        schema: nameSchema,
        name: mailbox.id,
        values: { name: mailbox.name },
        collection: 'mailproto/mailboxes',
    })
    const save = useMutation({
        mutationFn: (changes: Partial<NameValues>) =>
            atomic(() => {
                mailboxes.update(mailbox.id, draft => {
                    Object.assign(draft, changes)
                })
            }),
        onSuccess: (_saved, changes) => {
            if (live.markSaved(changes).isClean) onClose()
        },
        onError: live.onError,
    })
    const isSaving = save.isPending || live.isReading
    const onSave = async () => {
        if (isSaving) return
        const changes = await live.changes()
        if (changes) save.mutate(changes)
    }
    return {
        control: live.form.control,
        isDirty: live.isDirty,
        isSaving,
        save: () => void onSave(),
    }
}

export function RenameMailboxDialog(props: RenameProps) {
    const { control, isDirty, isSaving, save } = useRename(props)
    const close = () => {
        if (!isSaving) props.onClose()
    }
    return (
        <Dialog isOpen onClose={close} title="Rename mailbox" keepsDraft={isDirty}>
            <Dialog.Body>
                <TextInput
                    control={control}
                    name="name"
                    label="Name"
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={save}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isSaving} />
                <Dialog.ActionButton
                    label="Save"
                    onPress={save}
                    isDisabled={isSaving}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
