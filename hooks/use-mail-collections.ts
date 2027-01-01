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
    }
}
