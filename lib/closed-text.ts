/** Where an address delivers: its mailbox, or the group that it names. */
export interface Destination {
    kind: 'shared' | 'person' | 'removed' | 'group' | 'unknown'
    name: string
}

const WHERE: Record<Destination['kind'], (name: string) => string> = {
    shared: name => `the shared mailbox ${name}`,
    person: name => `the mailbox of ${name}`,
    removed: name => `the mailbox of ${name}, who was removed`,
    group: name => `each member of the group ${name}`,
    unknown: () => 'a mailbox that is not known',
}

export const whereText = ({ kind, name }: Destination) => WHERE[kind](name)

export const wasText = (old: Destination) =>
    old.kind === 'group' ? `Was an address of the group ${old.name}` : `Was in ${whereText(old)}`

/** The part of the question that says where new mail goes once the address is open. */
export function opensText(
    address: { localPart: string; domain: string },
    destination: Destination
) {
    const { localPart, domain } = address
    const mail =
        localPart === '*'
            ? `New mail to each name of ${domain} that has no address`
            : `New mail to ${localPart}@${domain}`
    const readers =
        destination.kind === 'removed' ? ' Only the members of that mailbox can read it.' : ''
    return `${mail} goes to ${whereText(destination)}. The mail that came before stays in its mailbox.${readers}`
}
