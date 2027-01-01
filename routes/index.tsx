import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function MailPage() {
    return (
        <View className="flex-1 bg-background p-4">
            <DocumentTitle pkg="Mail" />
            <PageHeading className="text-xl font-bold text-foreground md:text-2xl">
                Mail
            </PageHeading>
        </View>
    )
}
