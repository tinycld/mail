// Which address of a remote image the server asks for. No import of the server, so a unit test reads it.

/**
 * The URL when this server may ask for it: http or https, no user name, and the port of the web or `extraPort`, where 0
 * is none. Its host is checked by `fetch`.
 */
export function permitted(text: string, extraPort: number, base?: string): string | null {
    if (!URL.canParse(text, base)) return null
    const url = new URL(text, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username !== '' || url.password !== '') return null
    const ports = ['', '80', '443', ...(extraPort > 0 ? [String(extraPort)] : [])]
    return ports.includes(url.port) ? url.href : null
}
