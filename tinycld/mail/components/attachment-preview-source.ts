import type { FilePreviewSource } from '@tinycld/core/file-viewer/types'

const EXTENSION_TO_MIME: Record<string, string> = {
    // images
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    heic: 'image/heic',
    // documents
    pdf: 'application/pdf',
    txt: 'text/plain',
    md: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    xml: 'application/xml',
    // office
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    // archives
    zip: 'application/zip',
    gz: 'application/gzip',
    tar: 'application/x-tar',
    // media
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
}

export function mimeFromFilename(filename: string): string {
    const ext = filename.split('.').pop()?.toLowerCase() ?? ''
    return EXTENSION_TO_MIME[ext] ?? 'application/octet-stream'
}

// PocketBase stores files as {name}_{random10}.{ext}, or {name}_{random10} with
// no extension — strip the random suffix for display. The server strips it the
// same way (originalAttachmentName in server/send_draft.go).
export function cleanFilename(filename: string): string {
    const match = filename.match(/^(.+)_[a-zA-Z0-9]{10}(\.\w+)?$/)
    return match ? match[1] + (match[2] ?? '') : filename
}

// The name a stored attachment was attached under. The server records it in
// the message's attachment_names, because PocketBase rewrites a stored name
// past recovery; a message stored before that map existed falls back to the
// stored name without its random suffix.
export function attachmentDisplayName(
    stored: string,
    names: Record<string, string> | null | undefined
): string {
    return names?.[stored] || cleanFilename(stored)
}

export function attachmentToSource(args: {
    collectionId: string
    recordId: string
    filename: string
    originalName: string
    thumbnailFilename?: string
}): FilePreviewSource {
    return {
        collectionId: args.collectionId,
        recordId: args.recordId,
        fileName: args.filename,
        displayName: args.originalName,
        mimeType: mimeFromFilename(args.originalName),
        size: 0,
        thumbnailFileName: args.thumbnailFilename,
    }
}
