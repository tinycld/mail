import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button } from '@tinycld/core/client/ui/button'
import { TextInput, useForm, zodResolver } from '@tinycld/core/client/ui/form'
import { SlidersHorizontal, X } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { EMPTY_SEARCH, isSearchOn, searchFormSchema } from '../shared/search-form'
import { useMailSearchStore } from '../stores/mail-search-store'
import { SearchPanel } from './SearchPanel'

/** A pause in the typing, after which the search runs. */
const PAUSE_MS = 300

function useSearchBox() {
    const values = useMailSearchStore(s => s.form)
    const search = useMailSearchStore(s => s.search)
    // The whole form: the box shows the refusal of a third set of fields, which counts the fields of the panel
    const { control, handleSubmit } = useForm({
        resolver: zodResolver(searchFormSchema),
        values,
        mode: 'onChange',
    })
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
    /** Resolves when the search has the text of the box, or when the form refuses it. */
    const run = () => {
        clearTimeout(timer.current)
        return handleSubmit(search)()
    }
    useEffect(() => () => clearTimeout(timer.current), [])
    return {
        control,
        run,
        runSoon: () => {
            clearTimeout(timer.current)
            timer.current = setTimeout(() => void run(), PAUSE_MS)
        },
        clear: () => {
            clearTimeout(timer.current)
            search(EMPTY_SEARCH)
        },
        isOn: isSearchOn(values),
    }
}

/** The search box above the list, with the way to the filters. */
export function MailSearchBar() {
    const box = useSearchBox()
    const [isPanelOpen, setPanelOpen] = useState(false)
    const color = useThemeColor('muted-foreground')
    // The panel starts from the search, so the text that the box shows goes in first: the check of the form takes a moment
    const openPanel = () => void box.run().then(() => setPanelOpen(true))
    return (
        <View className="flex-row items-start gap-1 px-3 md:px-6">
            <View className="min-w-0 flex-1">
                <TextInput
                    control={box.control}
                    name="q"
                    accessibilityLabel="Search mail"
                    placeholder="Search mail"
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="search"
                    onValueChange={box.runSoon}
                    onSubmitEditing={() => void box.run()}
                />
            </View>
            <ClearButton isVisible={box.isOn} onPress={box.clear} />
            <Button
                variant="ghost"
                size="icon"
                accessibilityLabel="Search filters"
                onPress={openPanel}
            >
                <SlidersHorizontal size={20} color={color} />
            </Button>
            <SearchPanel isOpen={isPanelOpen} onClose={() => setPanelOpen(false)} />
        </View>
    )
}

function ClearButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const color = useThemeColor('muted-foreground')
    if (!isVisible) return null
    return (
        <Button variant="ghost" size="icon" accessibilityLabel="Clear search" onPress={onPress}>
            <X size={20} color={color} />
        </Button>
    )
}
