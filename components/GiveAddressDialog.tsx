import { createLiveQueryCollection, eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { atomic, performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { usePersons } from '@tinycld/core/client/lib/use-persons'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { SelectInput, useForm, useWatch, z, zodResolver } from '@tinycld/core/client/ui/form'
import { Text } from 'react-native'
import { useClosedAddresses } from '../hooks/use-closed-addresses'
import type { ClosedAddress } from '../hooks/use-closed-list'
import { useMailCollections } from '../hooks/use-mail-collections'
import { ready } from '../lib/change-states'
import { type Destination, opensText } from '../lib/closed-text'
import { asFieldError } from '../lib/refusals'
import { shownMailboxName } from '../shared/mailbox-name'

const schema = z.object({ target: z.string().min(1, 'Choose a mailbox') })
type Values = z.infer<typeof schema>

const NO_MAILBOX = 'This person has no mailbox yet.'
const OLD_MAILBOX = 'The address was in this mailbox. Use "Open again".'

interface Choice {
    value: string
    label: string
    destination: Destination
}

/** Each shared mailbox, and each person who is here. A guest has no mailbox. */
function useChoices(address: ClosedAddress): Choice[] {
    const { mailboxes } = useMailCollections()
    const { persons } = usePersons()
    const { data } = useLiveQuery({
        queryKey: ['mail-shared-mailboxes'],
        query: q => q.from({ box: mailboxes }).where(({ box }) => eq(box.kind, 'shared')),
    })
    const boxes = (data ?? [])
        .filter(box => box.id !== address.mailbox)
        .map(box => {
            const name = shownMailboxName(box.name)
            return {
                value: `box:${box.id}`,
                label: `Shared mailbox: ${name}`,
                destination: { kind: 'shared' as const, name },
            }
        })
    const people = persons
        .filter(person => !person.isGuest)
        .map(person => ({
            value: `person:${person.id}`,
            label: person.email ? `${person.name} (${person.email})` : person.name,
            destination: { kind: 'person' as const, name: person.name },
        }))
    return [...boxes, ...people].toSorted((a, b) => a.label.localeCompare(b.label))
}

/** The personal mailbox of a person, read once. */
function useInboxRead() {
    const { profiles } = useMailCollections()
    return async (user: string) => {
        const found = createLiveQueryCollection({
            query: q => q.from({ p: profiles }).where(({ p }) => eq(p.user, user)),
        })
        try {
            const rows = await ready(
                found.toArrayWhenReady(),
                new Error('The server did not answer. Try again.')
            )
            return rows[0]?.inbox ?? null
        } finally {
            await found.cleanup()
        }
    }
}

interface GiveProps {
    address: ClosedAddress
    /** The address is no longer in the closed list. */
    isGone: boolean
    onClose: () => void
}

function useGive({ address, onClose }: GiveProps) {
    const choices = useChoices(address)
    const closed = useClosedAddresses()
    const inboxOf = useInboxRead()
    const form = useForm<Values>({
        resolver: zodResolver(schema),
        defaultValues: { target: '' },
    })
    const chosen = useWatch({ control: form.control, name: 'target' })
    const refuse = (message: string) => form.setError('target', { type: 'server', message })
    const give = useMutation({
        mutationFn: async ({ target }: Values) => {
            const [kind, id = ''] = target.split(':')
            const mailbox = kind === 'person' ? await inboxOf(id) : id
            if (mailbox === null) return NO_MAILBOX
            if (mailbox === address.mailbox) return OLD_MAILBOX
            await performMutations(function* () {
                yield atomic(() => closed.open(address.id, mailbox))
            })
            return null
        },
        onSuccess: refusal => (refusal === null ? onClose() : refuse(refusal)),
        onError: error => {
            const showError = handleMutationErrorsWithForm({
                setError: form.setError,
                getValues: form.getValues,
                operation: 'mail.address.give',
            })
            showError(
                asFieldError(error, {
                    rule_denied: ['target', 'You cannot give this address to this mailbox.'],
                })
            )
        },
    })
    const submit = form.handleSubmit(values => {
        if (!give.isPending) give.mutate(values)
    })
    const destination = choices.find(choice => choice.value === chosen)?.destination
    return {
        control: form.control,
        options: choices.map(({ value, label }) => ({ value, label })),
        text: destination
            ? opensText(address, destination)
            : 'The mail that came before stays in its mailbox.',
        isBusy: give.isPending,
        submit: () => void submit(),
    }
}

export function GiveAddressDialog(props: GiveProps) {
    const { control, options, text, isBusy, submit } = useGive(props)
    const close = () => {
        if (!isBusy) props.onClose()
    }
    // The own write takes the row from the list at once: the dialog stays until the server has it
    if (props.isGone && !isBusy) return null
    return (
        <Dialog isOpen onClose={close} title="Give address to another mailbox">
            <Dialog.Body>
                <SelectInput control={control} name="target" label="Mailbox" options={options} />
                <Text className="text-sm text-foreground">{text}</Text>
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isBusy} />
                <Dialog.ActionButton
                    label="Give"
                    onPress={submit}
                    isDisabled={isBusy}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}
