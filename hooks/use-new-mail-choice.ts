import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { reloadList } from '../lib/reload-lists'
import schema from '../schema'

/** The own choice of the notifications of new mail: every sender, or known senders only. `server/notify.ts` reads it. */
export function useNewMailChoice() {
    const settings = usePackage('mail').collection(schema.settings)
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useMyLiveQuery((q, me) => q.from({ s: settings }).where(({ s }) => eq(s.user, me.userId)), {
        queryKey: ['mail-settings'],
    })
    const isError = isLoadingError || isCrashed
    const isReady = isSettled && !isError
    const row = data?.[0]
    const { mutate } = useMutation({
        // The id of the row is the id of its person, so there is one row
        mutationFn: async ({ userId, important }: { userId: string; important: boolean }) => {
            if (!settings.has(userId)) {
                return settings.insert({ id: userId, user: userId, important_only: important })
            }
            return settings.update(userId, draft => {
                draft.important_only = important
            })
        },
    })
    const { userId } = useFerrobase()
    const setImportantOnly = (important: boolean) => {
        if (isReady && userId !== null) mutate({ userId, important })
    }
    const retry = () => {
        reloadList([settings], query).catch(error => logFailure('mail.settings', error))
    }
    return {
        isImportantOnly: row?.important_only ?? false,
        setImportantOnly,
        isReady,
        isError,
        retry,
    }
}
