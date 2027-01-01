import './guards'
import './filters'
import './arrivals'
import './automation'
import './offboard'
import './delete-mailbox'
import './image-proxy'
import './push-off'
import './storage'
// Last: its `beforeCommit` hooks log each change that the others accept
import './audit'

export const unguardedCollections = {
    'mail/arrivals': 'The rules refuse each write of a user. Only a job writes it.',
}
