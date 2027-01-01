import { PageStack } from '@tinycld/core/client/components/PageStack'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function MailLayout() {
    return (
        <PackageSidebar sidebar={null}>
            <PageStack />
        </PackageSidebar>
    )
}
