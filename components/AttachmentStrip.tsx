import { PreviewModal } from '@tinycld/core/client/file-viewer/PreviewModal'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { formatBytes } from '@tinycld/core/shared/lib/format-utils'
import { Text, View } from 'react-native'
import { useMessageFiles } from '../hooks/use-message-files'
import type { Message } from '../hooks/use-messages'
import { CARD_EDGE } from '../lib/card-edge'
import { partAddress } from '../lib/load-body'
import { type Attachment, attachmentsOf, hasPreview } from '../shared/attachments'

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
            <Viewer messageId={message.id} files={files} />
        </View>
    )
}

function FileRow({ file, files }: { file: Attachment; files: Files }) {
    return (
        <View className="flex-row flex-wrap items-center gap-2 rounded border border-border p-2">
            <View className="min-w-32 flex-1">
                {/* Never cut: the end of a name says what the file is */}
                <Text className="text-sm text-foreground web:break-all">{file.name}</Text>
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
    if (!hasPreview(file.type)) return null
    return (
        <Button
            variant="outline"
            size="sm"
            accessibilityLabel={`Preview ${file.name}`}
            onPress={() => files.open(file)}
        >
            <ButtonText>Preview</ButtonText>
        </Button>
    )
}

function Viewer({ messageId, files }: { messageId: string; files: Files }) {
    const { preview, close, download } = files
    if (preview === null) return null
    const source = {
        fileId: `${messageId}/${preview.id}`,
        displayName: preview.name,
        mimeType: preview.type,
        size: preview.size,
        route: partAddress(messageId, preview.id),
    }
    return (
        <PreviewModal
            isVisible
            source={source}
            onClose={close}
            onDownload={() => download.mutate(preview)}
        />
    )
}
