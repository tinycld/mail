import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useParams } from 'one'
import { SubjectPage } from '../components/SubjectPage'
import { useMailCollections } from '../hooks/use-mail-collections'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ThreadPage() {
    const { id } = useParams<{ id: string }>()
    const { messages } = useMailCollections()
    // From the first message: a thread row has the subject in lower case
    const { data, isReady } = useLiveQuery({
        queryKey: ['mail-first-of-thread', id],
        query: query =>
            query
                .from({ message: messages })
                .where(({ message }) => eq(message.thread, id))
                .orderBy(({ message }) => message.received_at, 'asc')
                .limit(1),
    })
    return <SubjectPage row={data?.[0]} isReady={isReady} />
}
