import { usePackage } from '@ferrobase/client/react'
import mailproto from '../shared/mailproto'

/** The collections of `mailproto`, the mail store of this package. */
export function useMailCollections() {
    const mail = usePackage('mailproto')
    return {
        domains: mail.collection(mailproto.domains),
        mailboxes: mail.collection(mailproto.mailboxes),
        members: mail.collection(mailproto.members),
        addresses: mail.collection(mailproto.addresses),
        profiles: mail.collection(mailproto.profiles),
        identities: mail.collection(mailproto.identities),
        folders: mail.collection(mailproto.folders),
        threads: mail.collection(mailproto.threads),
        threadStates: mail.collection(mailproto.thread_states),
        states: mail.collection(mailproto.states),
        messages: mail.collection(mailproto.messages),
        deliveries: mail.collection(mailproto.deliveries),
    }
}
