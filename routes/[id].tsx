import { useParams } from 'one'
import { ThreadView } from '../components/ThreadView'
import { folderFrom } from '../lib/thread-view'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ThreadPage() {
    // `message`: the message of a link, such as of a search hit or a notification
    const params = useParams<{ id: string; in?: string; message?: string }>()
    const { id = '', message } = params
    // Another thread, or a link to another message of it, starts with its own open cards
    return (
        <ThreadView
            key={`${id}:${message ?? ''}`}
            id={id}
            folder={folderFrom(params.in)}
            message={message}
        />
    )
}
