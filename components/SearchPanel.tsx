import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import {
    FormErrorSummary,
    SelectInput,
    TextInput,
    Toggle,
    useForm,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { useMailboxes } from '../hooks/use-mailboxes'
import {
    EMPTY_SEARCH,
    SEARCH_FOLDERS,
    type SearchForm,
    searchFormSchema,
    WITHIN,
} from '../shared/search-form'
import { useMailSearchStore } from '../stores/mail-search-store'

const WITHIN_NAMES: Record<SearchForm['within'], string> = {
    '': 'any time',
    '1d': '1 day',
    '3d': '3 days',
    '1w': '1 week',
    '2w': '2 weeks',
    '1m': '1 month',
    '2m': '2 months',
    '6m': '6 months',
    '1y': '1 year',
}
const FOLDER_NAMES: Record<SearchForm['folder'], string> = {
    '': 'All folders',
    inbox: 'Inbox',
    starred: 'Starred',
    sent: 'Sent',
    drafts: 'Drafts',
    archive: 'Archive',
    junk: 'Spam',
    trash: 'Trash',
}
const WITHIN_OPTIONS = WITHIN.map(value => ({ value, label: WITHIN_NAMES[value] }))
const FOLDER_OPTIONS = SEARCH_FOLDERS.map(value => ({ value, label: FOLDER_NAMES[value] }))

interface PanelProps {
    isOpen: boolean
    onClose: () => void
}

/** The filters of a search: a sheet on a phone. */
export function SearchPanel({ isOpen, onClose }: PanelProps) {
    // Each open starts from the search of the screen
    if (!isOpen) return null
    return <Filters onClose={onClose} />
}

function useFilters(onClose: () => void) {
    const current = useMailSearchStore(s => s.form)
    const search = useMailSearchStore(s => s.search)
    const form = useForm({ resolver: zodResolver(searchFormSchema), defaultValues: current })
    const apply = (next: SearchForm) => {
        search(next)
        onClose()
    }
    return {
        control: form.control,
        errors: form.formState.errors,
        isSubmitted: form.formState.isSubmitted,
        isDirty: form.formState.isDirty,
        submit: () => void form.handleSubmit(apply)(),
        clear: () => apply({ ...EMPTY_SEARCH, q: current.q }),
    }
}

function Filters({ onClose }: { onClose: () => void }) {
    const { control, errors, isSubmitted, isDirty, submit, clear } = useFilters(onClose)
    const text = { control, autoCapitalize: 'none', autoCorrect: false } as const
    return (
        <Dialog isOpen onClose={onClose} title="Search filters" keepsDraft={isDirty}>
            <Dialog.Body>
                <FormErrorSummary errors={errors} isEnabled={isSubmitted} />
                <TextInput {...text} name="from" label="From" onSubmitEditing={submit} />
                <TextInput {...text} name="to" label="To" onSubmitEditing={submit} />
                <TextInput {...text} name="subject" label="Subject" onSubmitEditing={submit} />
                <TextInput {...text} name="body" label="Body" onSubmitEditing={submit} />
                <SelectInput
                    control={control}
                    name="within"
                    label="Date within"
                    options={WITHIN_OPTIONS}
                />
                <TextInput
                    {...text}
                    name="date"
                    label="Date"
                    hint="YYYY-MM-DD. Empty is today."
                    onSubmitEditing={submit}
                />
                <SelectInput
                    control={control}
                    name="folder"
                    label="Search in"
                    options={FOLDER_OPTIONS}
                />
                <MailboxFilter control={control} />
                <Toggle control={control} name="hasFiles" label="Has attachment" />
            </Dialog.Body>
            <Dialog.Footer>
                <Button variant="outline" onPress={clear}>
                    <ButtonText>Clear filters</ButtonText>
                </Button>
                <Dialog.ActionButton label="Search" onPress={submit} />
            </Dialog.Footer>
        </Dialog>
    )
}

function MailboxFilter({ control }: { control: ReturnType<typeof useFilters>['control'] }) {
    const { list } = useMailboxes()
    if (list.length < 2) return null
    const options = [
        { value: '', label: 'All mailboxes' },
        ...list.map(box => ({ value: box.id, label: box.label })),
    ]
    return <SelectInput control={control} name="mailbox" label="Mailbox" options={options} />
}
