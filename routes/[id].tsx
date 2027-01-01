import { useParams } from 'one'
import { ThreadView } from '../components/ThreadView'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ThreadPage() {
    // `message`: the message of a link, such as of a notification
    const { id = '', message } = useParams<{ id: string; message?: string }>()
    // Another thread, or a link to another message of it, starts with its own open cards
    return <ThreadView key={`${id}:${message ?? ''}`} id={id} message={message} />
}
