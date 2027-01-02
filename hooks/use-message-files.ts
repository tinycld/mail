import { useMutation } from '@tinycld/core/client/lib/mutations'
import { saveFromRoute } from '@tinycld/core/client/lib/save-file'
import { useState } from 'react'
import { partAddress } from '../lib/load-body'
import type { Attachment } from '../shared/attachments'

/**
 * The download and the preview of the files of one message. A route of a file takes no address with no sign-in, so core
 * loads it as the signed-in person. A phone does not hold the file in its memory for this; Android refuses one over 8 MB
 * (G251).
 */
export function useMessageFiles(messageId: string) {
    const [preview, setPreview] = useState<Attachment | null>(null)
    const download = useMutation({
        mutationFn: (file: Attachment) =>
            saveFromRoute({
                route: partAddress(messageId, file.id),
                fileName: file.name,
                mimeType: file.type,
            }),
    })
    const original = useMutation({
        mutationFn: () =>
            saveFromRoute({
                route: `/api/mailproto/messages/${messageId}/raw`,
                fileName: 'message.eml',
                mimeType: 'message/rfc822',
            }),
    })
    return { preview, open: setPreview, close: () => setPreview(null), download, original }
}
