import './guards'
import './filters'
import './arrivals'
import './offboard'
import './delete-mailbox'
import './push-off'
import './storage'
// Last: its `beforeCommit` hooks log each change that the others accept
import './audit'

export const unguardedCollections = {
    'mail/arrivals': 'The rules refuse each write of a user. Only a job writes it.',
    'mail/heirs': 'The rules refuse each user. Only the offboard writes it.',
}
