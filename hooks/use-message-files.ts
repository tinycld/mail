import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { saveFile } from '@tinycld/core/client/lib/save-file'
import { refusalOf } from '@tinycld/core/client/lib/server-fetch'
import { useState } from 'react'
import { dataUrlOf, partAddress } from '../lib/load-body'
import type { Attachment } from '../shared/attachments'

export type Preview =
    | { kind: 'image'; file: Attachment; url: string }
    | { kind: 'pdf'; file: Attachment; blob: Blob }

/** The download and the preview of the files of one message. A route of a file takes no address with no sign-in. */
export function useMessageFiles(messageId: string) {
    const serverFetch = useServerFetch()
    const [preview, setPreview] = useState<Preview | null>(null)
    const get = async (address: string) => {
        const response = await serverFetch(address)
        if (!response.ok) throw await refusalOf(response, 'The file did not load.')
        return response
    }
    const save = async (address: string, fileName: string, mimeType: string) => {
        const bytes = new Uint8Array(await (await get(address)).arrayBuffer())
        await saveFile({ bytes, fileName, mimeType })
    }
    const download = useMutation({
        mutationFn: (file: Attachment) =>
            save(partAddress(messageId, file.id), file.name, file.type),
    })
    const original = useMutation({
        mutationFn: () =>
            save(`/api/mailproto/messages/${messageId}/raw`, 'message.eml', 'message/rfc822'),
    })
    const open = useMutation({
        mutationFn: async ({ file, kind }: { file: Attachment; kind: Preview['kind'] }) => {
            const blob = await (await get(partAddress(messageId, file.id))).blob()
            // The page policy lets an image element load a `data:` URL, and the PDF viewer takes the bytes
            setPreview(
                kind === 'pdf'
                    ? { kind, file, blob }
                    : { kind, file, url: await dataUrlOf(new Blob([blob], { type: file.type })) }
            )
        },
    })
    return { preview, close: () => setPreview(null), download, original, open }
}
