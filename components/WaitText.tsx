import { Text } from 'react-native'

/** The text of `useNextPageWait`, in place of the spinner or button of what waits. */
export function WaitText({ text }: { text: string }) {
    return <Text className="px-4 py-3 text-center text-sm text-muted-foreground">{text}</Text>
}
