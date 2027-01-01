import { useParams } from 'one'
import { ThreadView } from '../components/ThreadView'
import { folderFrom } from '../lib/thread-view'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ThreadPage() {
    const params = useParams<{ id: string; in?: string }>()
    const id = params.id ?? ''
    // Another thread starts with its own open cards
    return <ThreadView key={id} id={id} folder={folderFrom(params.in)} />
}
