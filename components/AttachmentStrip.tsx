import { PdfCanvasViewer } from '@tinycld/core/client/file-viewer/PdfCanvasViewer'
import { PreviewModal } from '@tinycld/core/client/file-viewer/PreviewModal'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { formatBytes } from '@tinycld/core/shared/lib/format-utils'
import { Platform, Text, View } from 'react-native'
import { useMessageFiles } from '../hooks/use-message-files'
import type { Message } from '../hooks/use-messages'
import { CARD_EDGE } from '../lib/card-edge'
import { type Attachment, attachmentsOf, previewKind } from '../shared/attachments'

type Files = ReturnType<typeof useMessageFiles>

/** The files of a message, and the download of the message itself. */
export function AttachmentStrip({ message, shown }: { message: Message; shown: string[] }) {
    const files = useMessageFiles(message.id)
    const rows = attachmentsOf(message.parts, shown).map(file => (
        <FileRow key={file.id} file={file} files={files} />
    ))
    return (
        <View className={`gap-2 py-3 ${CARD_EDGE}`}>
            {rows}
            <Button
                variant="link"
                size="sm"
                className="self-start px-0"
                isDisabled={files.original.isPending}
                onPress={() => files.original.mutate()}
            >
                <ButtonText>Download original message</ButtonText>
            </Button>
            <ImageViewer files={files} />
            <PdfViewer files={files} />
        </View>
    )
}

function FileRow({ file, files }: { file: Attachment; files: Files }) {
    return (
        <View className="flex-row flex-wrap items-center gap-2 rounded border border-border p-2">
            <View className="min-w-32 flex-1">
                <Text numberOfLines={1} className="text-sm text-foreground">
                    {file.name}
                </Text>
                <Text className="text-xs text-muted-foreground">{formatBytes(file.size)}</Text>
            </View>
            <PreviewButton file={file} files={files} />
            <Button
                variant="outline"
                size="sm"
                accessibilityLabel={`Download ${file.name}`}
                isDisabled={files.download.isPending}
                onPress={() => files.download.mutate(file)}
            >
                <ButtonText>Download</ButtonText>
            </Button>
        </View>
    )
}

function PreviewButton({ file, files }: { file: Attachment; files: Files }) {
    const kind = previewKind(file.type, Platform.OS === 'web')
    if (kind === null) return null
    return (
        <Button
            variant="outline"
            size="sm"
            accessibilityLabel={`Preview ${file.name}`}
            isDisabled={files.open.isPending}
            onPress={() => files.open.mutate({ file, kind })}
        >
            <ButtonText>Preview</ButtonText>
        </Button>
    )
}

function ImageViewer({ files: { preview, close, download } }: { files: Files }) {
    if (preview?.kind !== 'image') return null
    const { file, url } = preview
    const source = {
        fileId: file.id,
        displayName: file.name,
        mimeType: file.type,
        size: file.size,
        url,
    }
    return (
        <PreviewModal
            isVisible
            source={source}
            onClose={close}
            onDownload={() => download.mutate(file)}
        />
    )
}

function PdfViewer({ files: { preview, close } }: { files: Files }) {
    if (preview?.kind !== 'pdf') return null
    return (
        <Dialog isOpen onClose={close} title={preview.file.name} size="full" presentation="dialog">
            <PdfCanvasViewer file={preview.blob} />
        </Dialog>
    )
}
