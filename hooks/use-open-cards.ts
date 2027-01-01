import { useState } from 'react'
import type { ThreadMessage } from './use-thread'

/**
 * Which cards of a thread are open: each unread message and the newest one, decided when the row first shows, so that the
 * mark as read closes no card. The person opens and closes them after that.
 */
export function useOpenCards(rows: ThreadMessage[]) {
    const [open, setOpen] = useState<ReadonlyMap<string, boolean>>(new Map())
    const fresh = rows.filter(row => !open.has(row.id))
    if (fresh.length > 0) {
        const added = fresh.map(row => [row.id, !row.seen || row.id === rows[0]?.id] as const)
        setOpen(new Map([...open, ...added]))
    }
    return {
        isOpen: (id: string) => open.get(id) ?? false,
        set: (id: string, isOpen: boolean) => setOpen(now => new Map(now).set(id, isOpen)),
    }
}
