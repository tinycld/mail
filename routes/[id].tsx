import { useParams } from 'one'
import { ThreadView } from '../components/ThreadView'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ThreadPage() {
    const { id = '' } = useParams<{ id: string }>()
    // Another thread starts with its own open cards
    return <ThreadView key={id} id={id} />
}
