package mail

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// verifyMailboxMembership checks that a user has access to a mailbox. Single-org:
// membership rows reference the users collection directly (the former user_org
// junction is gone), so the caller's user id IS the membership key.
func verifyMailboxMembership(app core.App, mailboxID, userID string) (*core.Record, error) {
	records, err := app.FindRecordsByFilter(
		"mail_mailbox_members",
		"mailbox = {:mailbox} && user = {:user}",
		"", // sort
		1,  // limit
		0,  // offset
		map[string]any{"mailbox": mailboxID, "user": userID},
	)
	if err != nil || len(records) == 0 {
		return nil, fmt.Errorf("user %s is not a member of mailbox %s", userID, mailboxID)
	}
	return records[0], nil
}

// userMailboxIDs returns the ids of the mailboxes the user is a member of,
// each once, in the order of the user's member rows. A person can hold a
// direct row and one derived row per group on the same mailbox
// (mailbox_member_groups.go), and every one of them gives the same access.
func userMailboxIDs(app core.App, userID string) ([]string, error) {
	rows, err := app.FindRecordsByFilter(
		"mail_mailbox_members",
		"user = {:user}",
		"",
		0,
		0,
		map[string]any{"user": userID},
	)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	seen := make(map[string]bool, len(rows))
	for _, row := range rows {
		id := row.GetString("mailbox")
		if seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	return ids, nil
}

// verifyAdmin checks that the authenticated user holds an administrative role.
// Single-org: role is a field on the users auth record, so this reads the
// already-authenticated record rather than a membership junction.
func verifyAdmin(auth *core.Record) error {
	if auth == nil {
		return fmt.Errorf("authentication required")
	}
	switch auth.GetString("role") {
	case "owner", "admin":
		return nil
	default:
		return fmt.Errorf("user %s is not an admin", auth.Id)
	}
}
