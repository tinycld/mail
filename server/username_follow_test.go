package mail

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"tinycld.org/core/offboard"
)

func newUsernameFollowApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app := newIdentityEditApp(t)
	registerUsernameFollowHook(app)
	return app
}

func renameUser(t *testing.T, app core.App, id, username string) error {
	t.Helper()
	user := mustRecord(t, app, "users", id)
	user.Set("username", username)
	return app.Save(user)
}

func TestUsernameFollow_RenameMovesAddressAndKeepsTheOld(t *testing.T) {
	t.Parallel()
	app := newUsernameFollowApp(t)
	s := seedIdentityEdit(t, app)

	if err := renameUser(t, app, s.ann.Id, "anna"); err != nil {
		t.Fatalf("rename: %v", err)
	}
	assertIdentityField(t, app, s, "email_name", "anna")
	if got := primaryRowOf(t, app, s.annInbox.Id).GetString("local_part"); got != "anna" {
		t.Fatalf("primary = %q, want anna", got)
	}
	old, err := findAddressRow(app, "ann", s.domain.Id)
	if err != nil || old == nil || old.GetString("mailbox") != s.annInbox.Id || old.GetBool("is_primary") {
		t.Fatalf("ann@ must stay as an added address of ann's inbox: %v %v", old, err)
	}
}

func TestUsernameFollow_TakenNameRefusesTheRename(t *testing.T) {
	t.Parallel()
	app := newUsernameFollowApp(t)
	s := seedIdentityEdit(t, app)

	err := renameUser(t, app, s.ann.Id, "team") // the shared inbox's address
	if err == nil || !strings.Contains(err.Error(), "username") {
		t.Fatalf("err = %v, want a username field error", err)
	}
	if got := mustRecord(t, app, "users", s.ann.Id).GetString("username"); got != "ann" {
		t.Fatalf("username = %q, want ann (rolled back)", got)
	}
	assertIdentityField(t, app, s, "email_name", "ann")
}

func TestUsernameFollow_CustomEmailNameIsLeftAlone(t *testing.T) {
	t.Parallel()
	app := newUsernameFollowApp(t)
	s := seedIdentityEdit(t, app)
	identity := mustRecord(t, app, "mail_identities", s.annID.Id)
	identity.Set("email_name", "a.smith")
	if err := app.Save(identity); err != nil {
		t.Fatalf("custom name: %v", err)
	}
	if err := renameUser(t, app, s.ann.Id, "anna"); err != nil {
		t.Fatalf("rename: %v", err)
	}
	assertIdentityField(t, app, s, "email_name", "a.smith")
}

func TestUsernameFollow_OffboardingDoesNotFollow(t *testing.T) {
	t.Parallel()
	app := newUsernameFollowApp(t)
	s := seedIdentityEdit(t, app)
	if _, err := offboard.OffboardUser(app, s.ann.Id, offboard.Plan{Mode: offboard.ModeKeep}, ""); err != nil {
		t.Fatalf("offboard: %v", err)
	}
	identity := mustRecord(t, app, "mail_identities", s.annID.Id)
	if strings.HasPrefix(identity.GetString("email_name"), "deleted-") {
		t.Fatalf("a tombstone username became a mail name: %q", identity.GetString("email_name"))
	}
}

// A rule address with the old name stays too, as the mail settings rename
// does with "Keep the old addresses" on.
func TestUsernameFollow_KeepsTheOldRuleAddress(t *testing.T) {
	t.Parallel()
	app := newUsernameFollowApp(t)
	s := seedIdentityEdit(t, app)
	second := saveRealRecord(t, app, "mail_domains", map[string]any{"domain": "second.org", "verified": true, "coverage": coverageEveryone})
	if row, err := findAddressRow(app, "ann", second.Id); err != nil || row == nil {
		t.Fatalf("seed: ann@second.org = %v %v", row, err)
	}

	if err := renameUser(t, app, s.ann.Id, "anna"); err != nil {
		t.Fatalf("rename: %v", err)
	}
	if row, err := findAddressRow(app, "anna", second.Id); err != nil || row == nil || row.GetString("source") != addressSourceRule {
		t.Fatalf("anna@second.org = %v %v, want a rule row", row, err)
	}
	old, err := findAddressRow(app, "ann", second.Id)
	if err != nil || old == nil || old.GetString("mailbox") != s.annInbox.Id || old.GetString("source") != addressSourceManual {
		t.Fatalf("ann@second.org = %v %v, want a kept manual row of ann's inbox", old, err)
	}
}
