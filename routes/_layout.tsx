import { PageStack } from '@tinycld/core/client/components/PageStack'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { DeleteForeverDialog } from '../components/DeleteForeverDialog'
import { MailSidebar } from '../components/MailSidebar'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function MailLayout() {
    return (
        <PackageSidebar sidebar={<MailSidebar />}>
            <PageStack />
            <DeleteForeverDialog />
        </PackageSidebar>
    )
}
