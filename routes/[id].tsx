import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useParams } from 'one'
import { SubjectPage } from '../components/SubjectPage'
import { useMailCollections } from '../hooks/use-mail-collections'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ThreadPage() {
    const { id } = useParams<{ id: string }>()
    const { threads } = useMailCollections()
    const { record, isLoading } = useRecord(threads, id)
    return <SubjectPage row={record} isReady={!isLoading} />
}
