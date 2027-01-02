// The built-in push of `mailproto` is off for each person, on each profile (G208, G229). It sends the sender and the
// subject of new mail to the devices of a person, and it does not ask the level of that person in Mail. The notification
// of this package (`notify.ts`) asks it, and with both push a phone would show each mail two times.
//
// `mailproto` gives a push only to a user whose `profiles.notify` is `all` (`src/after_commit.rs`), so a user with no
// profile yet gets none. At the pin, the writers of a profile are the reconciler, the seed and a client, and no
// delivery: so no hook here runs in the transaction of a delivery. The seed writes with static SQL, and no hook runs for
// it: a seeded profile has `all` until its next write.
import { hooks } from 'ferrobase:server'

const turnOff = ({ record }: { record: { notify: 'all' | 'off' } }) => {
    record.notify = 'off'
}
hooks.before('mailproto/profiles', 'create', turnOff)
hooks.before('mailproto/profiles', 'update', turnOff)
