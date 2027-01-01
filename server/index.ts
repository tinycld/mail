import './guards'
import './filters'
import './arrivals'
import './offboard'
import './image-proxy'
import './delete-mailbox'
import './push-off'
import './storage'
// Last: its `beforeCommit` hooks log each change that the others accept
import './audit'

export const unguardedCollections = {
    'mail/arrivals': 'The rules refuse each write of a user. Only a job writes it.',
}
