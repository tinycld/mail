import { eq } from '@tanstack/db'
import { materialize, useLiveQuery } from '@tanstack/react-db'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { reloadList } from '../lib/reload-lists'
import type { SpecialFolder } from '../lib/thread-view'
import { useMailCollections } from './use-mail-collections'
import { useOwnMemberships } from './use-own-memberships'

export type FolderIds = Partial<Record<SpecialFolder, string>>

export interface Mailbox {
    id: string
    label: string
    isOwn: boolean
    folders: FolderIds
}

/**
 * The mailboxes whose mail the person reads, which are those where they are a member: the own one, the shared ones,
 * and the personal ones of a removed person. The own one is first.
 */
export function useMailboxes() {
    const { user } = useAuth()
    const { mailboxes, folders } = useMailCollections()
    const users = useUsers()
    const memberships = useOwnMemberships()
    const boxes = useLiveQuery({
        queryKey: ['mail-mailboxes'],
        query: q =>
            q.from({ box: mailboxes }).select(({ box }) => ({
                id: box.id,
                kind: box.kind,
                owner: box.owner,
                name: box.name,
                displayName: box.display_name,
                person: materialize(
                    q
                        .from({ u: users })
                        .where(({ u }) => eq(u.id, box.owner))
                        .findOne()
                ),
            })),
    })
    const special = useLiveQuery({
        queryKey: ['mail-folders'],
        query: q => q.from({ folder: folders }),
    })

    const foldersOf = new Map<string, FolderIds>()
    for (const { id, mailbox, special: kind } of special.data ?? []) {
        if (!kind) continue
        foldersOf.set(mailbox, { ...foldersOf.get(mailbox), [kind]: id })
    }
    const labelOf = (box: NonNullable<typeof boxes.data>[number]) => {
        if (box.kind !== 'personal') {
            return box.name || box.displayName || 'Mailbox without a name'
        }
        if (box.owner === user.id) return 'Personal'
        // The email name of a removed person can be the name of a new person (who gets no address from it), so the mailbox
        // has the name of the removed person
        return box.person?.name || box.displayName || 'Mailbox of a removed person'
    }
    const own = (boxes.data ?? []).filter(box => memberships.mailboxIds.has(box.id))
    const list: Mailbox[] = own.map(box => ({
        id: box.id,
        label: labelOf(box),
        isOwn: box.kind === 'personal' && box.owner === user.id,
        folders: foldersOf.get(box.id) ?? {},
    }))
    list.sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || a.label.localeCompare(b.label))

    return {
        list,
        /** Each folder by its id, also those with no special role. */
        folderOf: new Map((special.data ?? []).map(folder => [folder.id, folder])),
        /** The id of the own personal mailbox, or null. */
        own: list.find(box => box.isOwn)?.id ?? null,
        isReady: boxes.isReady && special.isReady && memberships.isReady,
        isError:
            boxes.isLoadingError ||
            boxes.isCrashed ||
            special.isLoadingError ||
            special.isCrashed ||
            memberships.isError,
        retry: () => {
            Promise.all([
                reloadList([mailboxes, users], boxes.collection),
                reloadList([folders], special.collection),
                reloadList([...memberships.sources], memberships.collection),
            ]).catch(error => logFailure('mail.mailboxes', error))
        },
    }
}
