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
    'mail/heirs': 'The rules refuse each user. Only the offboard writes it.',
    'mail/notices': 'The schema has no rule, so no user reads or writes it.',
    'mail/settings': 'A person writes only their own choice, with each access level.',
}
