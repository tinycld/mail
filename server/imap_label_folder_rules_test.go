package mail

import (
	"errors"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/emersion/go-imap/v2"
)

// IMAP CREATE, DELETE and RENAME of "Labels/<name>" write org-wide labels
// (user = ""). The labels collection rules decide who may do that in the web
// app; these tests pin that IMAP asks the same rules instead of letting any
// writable session through.

func labelRulesEnv(t *testing.T, role string) (*imapSession, core.App) {
	t.Helper()
	app := newRealSchemaApp(t)
	user := saveRealRecord(t, app, "users", map[string]any{
		"email": role + "@example.org", "username": role, "name": role, "role": role,
	})
	saveRealRecord(t, app, "labels", map[string]any{"name": "Shared", "color": "#000000", "user": ""})
	return &imapSession{app: app, user: user}, app
}

func orgLabelNames(t *testing.T, app core.App) map[string]bool {
	t.Helper()
	records, err := app.FindRecordsByFilter("labels", `user = ""`, "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	names := make(map[string]bool, len(records))
	for _, r := range records {
		names[r.GetString("name")] = true
	}
	return names
}

func TestIMAPLabelFolder_GuestCannotManageOrgLabels(t *testing.T) {
	t.Parallel()

	t.Run("create", func(t *testing.T) {
		t.Parallel()
		s, app := labelRulesEnv(t, "guest")
		if err := s.Create("Labels/New", nil); err == nil {
			t.Fatal("a guest created an org label over IMAP")
		}
		if orgLabelNames(t, app)["New"] {
			t.Fatal("the refused CREATE left a label behind")
		}
	})

	t.Run("delete", func(t *testing.T) {
		t.Parallel()
		s, app := labelRulesEnv(t, "guest")
		if err := s.Delete("Labels/Shared"); err == nil {
			t.Fatal("a guest deleted an org label over IMAP")
		}
		if !orgLabelNames(t, app)["Shared"] {
			t.Fatal("the org label is gone")
		}
	})

	t.Run("rename", func(t *testing.T) {
		t.Parallel()
		s, app := labelRulesEnv(t, "guest")
		if err := s.Rename("Labels/Shared", "Labels/Renamed", nil); err == nil {
			t.Fatal("a guest renamed an org label over IMAP")
		}
		names := orgLabelNames(t, app)
		if !names["Shared"] || names["Renamed"] {
			t.Fatalf("the org label changed: %v", names)
		}
	})
}

// requireNoPerm fails unless err is the IMAP refusal NO [NOPERM].
func requireNoPerm(t *testing.T, command string, err error) {
	t.Helper()
	requireCode(t, command, err, imap.ResponseCodeNoPerm)
}

// requireCode fails unless err is an IMAP NO with the given response code.
func requireCode(t *testing.T, command string, err error, code imap.ResponseCode) {
	t.Helper()
	var imapErr *imap.Error
	if !errors.As(err, &imapErr) || imapErr.Type != imap.StatusResponseTypeNo || imapErr.Code != code {
		t.Fatalf("%s = %v, want NO [%s]", command, err, code)
	}
}

// A caller who cannot see a shared label (a guest: the list rule hides every
// label) gets the answer they would get for a label that does not exist, so
// CREATE, DELETE and RENAME reveal nothing the list rule hides. DELETE and
// RENAME say NONEXISTENT; CREATE says NOPERM, the answer a guest gets for any
// new name, because the create rule admits only owners and admins and they
// see every shared label.
func TestIMAPLabelFolder_InvisibleLabelLooksMissing(t *testing.T) {
	t.Parallel()
	s, app := labelRulesEnv(t, "guest")

	requireCode(t, "DELETE missing", s.Delete("Labels/NoSuch"), imap.ResponseCodeNonExistent)
	requireCode(t, "DELETE hidden", s.Delete("Labels/Shared"), imap.ResponseCodeNonExistent)
	requireCode(t, "RENAME missing", s.Rename("Labels/NoSuch", "Labels/Other", nil), imap.ResponseCodeNonExistent)
	requireCode(t, "RENAME hidden", s.Rename("Labels/Shared", "Labels/Other", nil), imap.ResponseCodeNonExistent)
	requireNoPerm(t, "CREATE new", s.Create("Labels/BrandNew", nil))
	requireNoPerm(t, "CREATE hidden", s.Create("Labels/Shared", nil))

	shared, err := app.FindRecordsByFilter("labels", `user = "" && name = "Shared"`, "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(shared) != 1 {
		t.Fatalf("%d shared labels named Shared after the refused commands, want 1", len(shared))
	}
}

// RENAME onto the name of another shared label the caller can see is refused
// with ALREADYEXISTS, as CREATE of that name is, and leaves both labels.
func TestIMAPLabelFolder_RenameOntoExistingLabel(t *testing.T) {
	t.Parallel()
	s, app := labelRulesEnv(t, "admin")
	saveRealRecord(t, app, "labels", map[string]any{"name": "Other", "color": "#000000", "user": ""})

	requireCode(t, "RENAME onto existing", s.Rename("Labels/Shared", "Labels/Other", nil), imap.ResponseCodeAlreadyExists)
	names := orgLabelNames(t, app)
	if !names["Shared"] || !names["Other"] {
		t.Fatalf("shared labels after the refused RENAME: %v", names)
	}
}

// A member sees shared labels, so creating an existing name says so.
func TestIMAPLabelFolder_VisibleExistingLabelAlreadyExists(t *testing.T) {
	t.Parallel()
	s, _ := labelRulesEnv(t, "member")
	requireCode(t, "CREATE existing", s.Create("Labels/Shared", nil), imap.ResponseCodeAlreadyExists)
}

// A shared label reaches everybody's items, so only an owner or admin may
// create, rename or delete one — over IMAP as in the web app.
func TestIMAPLabelFolder_MemberCannotManageOrgLabels(t *testing.T) {
	t.Parallel()
	s, app := labelRulesEnv(t, "member")

	requireNoPerm(t, "CREATE", s.Create("Labels/New", nil))
	requireNoPerm(t, "RENAME", s.Rename("Labels/Shared", "Labels/Renamed", nil))
	requireNoPerm(t, "DELETE", s.Delete("Labels/Shared"))

	names := orgLabelNames(t, app)
	if names["New"] || names["Renamed"] || !names["Shared"] {
		t.Fatalf("org labels changed after refused commands: %v", names)
	}
}

func TestIMAPLabelFolder_AdminManagesOrgLabels(t *testing.T) {
	t.Parallel()
	for _, role := range []string{"admin", "owner"} {
		t.Run(role, func(t *testing.T) {
			t.Parallel()
			s, app := labelRulesEnv(t, role)

			if err := s.Create("Labels/New", nil); err != nil {
				t.Fatalf("CREATE: %v", err)
			}
			if err := s.Rename("Labels/New", "Labels/Renamed", nil); err != nil {
				t.Fatalf("RENAME: %v", err)
			}
			if err := s.Delete("Labels/Shared"); err != nil {
				t.Fatalf("DELETE: %v", err)
			}
			names := orgLabelNames(t, app)
			if names["New"] || !names["Renamed"] || names["Shared"] {
				t.Fatalf("org labels after CREATE, RENAME, DELETE: %v", names)
			}
		})
	}
}

// The labels list rule hides every label from a guest. IMAP reads labels
// through that rule, so a guest who is a member of an inbox neither lists a
// shared label's folder nor files a message into it.
func TestIMAPLabelFolder_GuestSeesNoLabels(t *testing.T) {
	t.Parallel()
	s, app := labelRulesEnv(t, "guest")

	list, err := listUserFolders(app, s.user, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range list {
		if f.Mailbox == "Labels/Shared" {
			t.Fatal("LIST shows a shared label to a guest")
		}
	}

	label, err := findFolderLabel(app, "Shared", s.user)
	if err != nil {
		t.Fatal(err)
	}
	if label != nil {
		t.Fatal("a guest's Labels/Shared folder resolves to the shared label")
	}

	mailbox := seedRealMailbox(t, app)
	s.mailboxIndex = []mailboxContext{{name: "Owner", mailboxID: mailbox.Id}}
	if _, err := s.resolveDestination("Labels/Shared"); !errors.Is(err, errNoSuchDestination) {
		t.Fatalf("destination Labels/Shared for a guest = %v, want [TRYCREATE]", err)
	}
}

// A member lists and opens the shared label and their own, through the same
// rule.
func TestIMAPLabelFolder_MemberSeesSharedAndOwnLabels(t *testing.T) {
	t.Parallel()
	s, app := labelRulesEnv(t, "member")
	saveRealRecord(t, app, "labels", map[string]any{"name": "Mine", "color": "#000000", "user": s.user.Id})

	list, err := listUserFolders(app, s.user, nil)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, f := range list {
		seen[f.Mailbox] = true
	}
	if !seen["Labels/Shared"] || !seen["Labels/Mine"] {
		t.Fatalf("LIST = %v, want Labels/Shared and Labels/Mine", seen)
	}
	for _, name := range []string{"Shared", "Mine"} {
		label, err := findFolderLabel(app, name, s.user)
		if err != nil || label == nil {
			t.Fatalf("findFolderLabel(%s) = %v, %v; want the label", name, label, err)
		}
	}
}

// A personal label is its owner's alone: another user's IMAP session neither
// lists it nor opens its folder.
func TestIMAPLabelFolder_OtherUsersPersonalLabelIsHidden(t *testing.T) {
	t.Parallel()
	s, app := labelRulesEnv(t, "member")
	other := saveRealRecord(t, app, "users", map[string]any{
		"email": "other@example.org", "username": "other", "name": "Other", "role": "member",
	})
	saveRealRecord(t, app, "labels", map[string]any{"name": "OthersPrivate", "color": "#000000", "user": other.Id})

	list, err := listUserFolders(app, s.user, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range list {
		if f.Mailbox == "Labels/OthersPrivate" {
			t.Fatal("LIST shows another user's personal label")
		}
	}

	label, err := findFolderLabel(app, "OthersPrivate", s.user)
	if err != nil {
		t.Fatal(err)
	}
	if label != nil {
		t.Fatal("the folder of another user's personal label resolves to that label")
	}

	// COPY, MOVE and APPEND into the folder would apply the label; the folder
	// does not exist for this user, so the client is told to create it. The
	// shared label's folder resolves, so the refusal is about the label.
	mailbox := seedRealMailbox(t, app)
	s.mailboxIndex = []mailboxContext{{name: "Owner", mailboxID: mailbox.Id}}
	if _, err := s.resolveDestination("Labels/Shared"); err != nil {
		t.Fatalf("destination Labels/Shared = %v, want it to resolve", err)
	}
	if _, err := s.resolveDestination("Labels/OthersPrivate"); !errors.Is(err, errNoSuchDestination) {
		t.Fatalf("destination Labels/OthersPrivate = %v, want [TRYCREATE]", err)
	}
}
