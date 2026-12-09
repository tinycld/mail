package mail

import (
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"tinycld.org/core/rlstest"
	"tinycld.org/core/sendercontainment"
)

// setupContainmentApp builds the columns ConcentratedSender reads plus the
// users and notifications ContainSender writes.
func setupContainmentApp(t *testing.T) *tests.TestApp {
	t.Helper()

	app, err := tests.NewTestApp()
	if err != nil {
		t.Fatalf("NewTestApp: %v", err)
	}
	t.Cleanup(app.Cleanup)

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	users.Fields.Add(&core.SelectField{
		Name: "role", MaxSelect: 1,
		Values: []string{"owner", "admin", "member", "guest"},
	})
	users.Fields.Add(&core.BoolField{Name: "disabled"})
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}

	messages := core.NewBaseCollection("mail_messages")
	messages.Fields.Add(&core.TextField{Name: "delivery_status"})
	messages.Fields.Add(&core.TextField{Name: "bounce_class"})
	messages.Fields.Add(&core.DateField{Name: "date"})
	messages.Fields.Add(&core.TextField{Name: "sent_by"})
	if err := app.Save(messages); err != nil {
		t.Fatal(err)
	}

	notifications := core.NewBaseCollection("notifications")
	notifications.Fields.Add(&core.RelationField{Name: "user", CollectionId: users.Id, MaxSelect: 1})
	for _, f := range []string{"type", "package", "title", "body", "url"} {
		notifications.Fields.Add(&core.TextField{Name: f})
	}
	notifications.Fields.Add(&core.JSONField{Name: "metadata"})
	notifications.Fields.Add(&core.BoolField{Name: "read"})
	if err := app.Save(notifications); err != nil {
		t.Fatal(err)
	}

	return app
}

func seedSender(t *testing.T, app *tests.TestApp, email, role string) *core.Record {
	t.Helper()
	users, _ := app.FindCollectionByNameOrId("users")
	u := core.NewRecord(users)
	u.Set("email", email)
	rlstest.SetPassword(u, "Password123!")
	u.Set("role", role)
	if err := app.Save(u); err != nil {
		t.Fatalf("seed %s: %v", email, err)
	}
	return u
}

// The failure kinds a provider reports, as applyDeliveryEvent stores them.
const (
	hardBounce = "hard"
	softBounce = "soft"
	complaint  = "complaint"
)

// seedFailure stores one failed message the way applyDeliveryEvent does: a
// complaint is delivery_status spam_complaint, any bounce is bounced with its
// class ("" when the provider did not say).
func seedFailure(t *testing.T, app *tests.TestApp, sentBy, class string, at time.Time) {
	t.Helper()
	col, _ := app.FindCollectionByNameOrId("mail_messages")
	rec := core.NewRecord(col)
	status := "bounced"
	if class == complaint {
		status = "spam_complaint"
	}
	rec.Set("delivery_status", status)
	rec.Set("bounce_class", class)
	rec.Set("sent_by", sentBy)
	rec.Set("date", at.UTC().Format("2006-01-02 15:04:05.000Z"))
	if err := app.Save(rec); err != nil {
		t.Fatalf("seed failure: %v", err)
	}
}

func TestConcentratedSender_FindsTheDominantAccount(t *testing.T) {
	app := setupContainmentApp(t)
	now := time.Now().UTC()
	bad := seedSender(t, app, "compromised@example.com", "member")
	ok := seedSender(t, app, "normal@example.com", "member")

	for i := 0; i < 9; i++ {
		seedFailure(t, app, bad.Id, complaint, now)
	}
	seedFailure(t, app, ok.Id, hardBounce, now)

	got, n, err := ConcentratedSender(app, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatalf("ConcentratedSender: %v", err)
	}
	if got != bad.Id {
		t.Errorf("sender = %q, want the dominant account", got)
	}
	if n != 9 {
		t.Errorf("failures = %d, want 9", n)
	}
}

// Failures spread across the organisation are a list problem, not one
// person's doing — and disabling somebody over a coincidence is worse than
// not acting, because they cannot undo it themselves.
func TestConcentratedSender_SpreadFailuresBlameNobody(t *testing.T) {
	app := setupContainmentApp(t)
	now := time.Now().UTC()

	for i := 0; i < 4; i++ {
		u := seedSender(t, app, string(rune('a'+i))+"@example.com", "member")
		for j := 0; j < 3; j++ {
			seedFailure(t, app, u.Id, hardBounce, now)
		}
	}

	got, _, err := ConcentratedSender(app, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatalf("ConcentratedSender: %v", err)
	}
	if got != "" {
		t.Errorf("sender = %q, want none — no account dominates", got)
	}
}

// Two failures from one person is a Tuesday. Concentration only means
// something once there are enough failures that it cannot be chance.
func TestConcentratedSender_TooFewFailuresToAttribute(t *testing.T) {
	app := setupContainmentApp(t)
	now := time.Now().UTC()
	u := seedSender(t, app, "unlucky@example.com", "member")

	for i := 0; i < 3; i++ {
		seedFailure(t, app, u.Id, hardBounce, now)
	}

	got, _, err := ConcentratedSender(app, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatalf("ConcentratedSender: %v", err)
	}
	if got != "" {
		t.Errorf("sender = %q, want none — three failures is not a pattern", got)
	}
}

// A soft bounce (a full mailbox, greylisting) is the recipient's problem and
// says nothing about the sender. A bounce the provider did not classify could
// be either, and an uncertain signal must not lock anybody out. Neither kind
// may count toward a finding.
func TestConcentratedSender_CountsOnlyHardBouncesAndComplaints(t *testing.T) {
	app := setupContainmentApp(t)
	now := time.Now().UTC()
	u := seedSender(t, app, "busy@example.com", "member")

	for i := 0; i < 10; i++ {
		seedFailure(t, app, u.Id, softBounce, now)
		seedFailure(t, app, u.Id, "", now)
	}
	for i := 0; i < 4; i++ {
		seedFailure(t, app, u.Id, hardBounce, now)
	}

	got, _, err := ConcentratedSender(app, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatalf("ConcentratedSender: %v", err)
	}
	if got != "" {
		t.Errorf("sender = %q, want none — only four failures say anything about the sender", got)
	}

	seedFailure(t, app, u.Id, complaint, now)
	got, n, err := ConcentratedSender(app, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatalf("ConcentratedSender: %v", err)
	}
	if got != u.Id || n != 5 {
		t.Errorf("sender = %q with %d failures, want the account with 5", got, n)
	}
}

// Failures outside the window must not implicate somebody for last month.
func TestConcentratedSender_RespectsTheWindow(t *testing.T) {
	app := setupContainmentApp(t)
	now := time.Now().UTC()
	u := seedSender(t, app, "historic@example.com", "member")

	for i := 0; i < 20; i++ {
		seedFailure(t, app, u.Id, complaint, now.AddDate(0, 0, -30))
	}

	got, _, err := ConcentratedSender(app, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatalf("ConcentratedSender: %v", err)
	}
	if got != "" {
		t.Errorf("sender = %q, want none — those failures are outside the window", got)
	}
}

// Received mail carries no sender, and inbound failures must never implicate
// anybody.
func TestConcentratedSender_IgnoresUnattributedFailures(t *testing.T) {
	app := setupContainmentApp(t)
	now := time.Now().UTC()

	for i := 0; i < 20; i++ {
		seedFailure(t, app, "", hardBounce, now)
	}

	got, _, err := ConcentratedSender(app, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatalf("ConcentratedSender: %v", err)
	}
	if got != "" {
		t.Errorf("sender = %q, want none — unattributed failures blame nobody", got)
	}
}

func TestContainSender_DisablesAndTellsTheAdministrators(t *testing.T) {
	app := setupContainmentApp(t)
	owner := seedSender(t, app, "owner@example.com", "owner")
	bad := seedSender(t, app, "compromised@example.com", "member")

	if err := ContainSender(app, bad.Id, 9, time.Now().UTC().AddDate(0, 0, -7)); err != nil {
		t.Fatalf("ContainSender: %v", err)
	}

	fresh, _ := app.FindRecordById("users", bad.Id)
	if !fresh.GetBool("disabled") {
		t.Error("the account was not disabled")
	}

	notices, err := app.FindRecordsByFilter("notifications", "user = {:u}", "", 0, 0,
		map[string]any{"u": owner.Id})
	if err != nil {
		t.Fatal(err)
	}
	if len(notices) != 1 {
		t.Fatalf("the owner got %d notices, want 1 — somebody has to restore the account", len(notices))
	}
	if body := notices[0].GetString("body"); body == "" {
		t.Error("the notice must say what happened and how to undo it")
	}
	// A literal on purpose: the notice must open the members screen, where the
	// administrator finds the account. The drawer pushes the url at the router
	// verbatim.
	if url := notices[0].GetString("url"); url != "/a/settings/members" {
		t.Errorf("notice url = %q, want %q", url, "/a/settings/members")
	}
}

// Another package reaches containment only through core's registry, with a
// window of its choice. This is the path it was built for.
func TestSenderContainment_ThroughTheRegistry(t *testing.T) {
	app := setupContainmentApp(t)
	now := time.Now().UTC()
	seedSender(t, app, "owner@example.com", "owner")
	bad := seedSender(t, app, "compromised@example.com", "member")
	ok := seedSender(t, app, "normal@example.com", "member")
	for i := 0; i < 9; i++ {
		seedFailure(t, app, bad.Id, complaint, now)
	}
	seedFailure(t, app, ok.Id, hardBounce, now)

	r := sendercontainment.NewRegistry()
	registerSenderContainment(r)

	findings, partial, errs := r.Find(app, now.Add(-24*time.Hour))
	if partial || len(errs) != 0 {
		t.Fatalf("Find: partial = %v, errs = %v", partial, errs)
	}
	want := sendercontainment.Finding{Slug: "mail", UserID: bad.Id, Failures: 9}
	if len(findings) != 1 || findings[0] != want {
		t.Fatalf("findings = %v, want [%v]", findings, want)
	}
	if fresh, _ := app.FindRecordById("users", bad.Id); fresh.GetBool("disabled") {
		t.Fatal("Find disabled the account; it must change nothing")
	}

	contained, errs := r.Contain(app, now.Add(-24*time.Hour))
	if len(errs) != 0 || len(contained) != 1 || contained[0].UserID != bad.Id {
		t.Fatalf("Contain = (%v, %v), want the compromised account", contained, errs)
	}
	if fresh, _ := app.FindRecordById("users", bad.Id); !fresh.GetBool("disabled") {
		t.Error("the account was not disabled")
	}
	if fresh, _ := app.FindRecordById("users", ok.Id); fresh.GetBool("disabled") {
		t.Error("an unremarkable sender was disabled")
	}

	// A window that starts after the failures implicates nobody.
	if findings, _, _ := r.Find(app, now.Add(time.Hour)); len(findings) != 0 {
		t.Errorf("findings outside the window = %v, want none", findings)
	}
}

// Re-notifying every sweep would train the administrators to ignore the
// notice, which is the opposite of what it is for.
func TestContainSender_AlreadyContainedIsQuiet(t *testing.T) {
	app := setupContainmentApp(t)
	owner := seedSender(t, app, "owner@example.com", "owner")
	bad := seedSender(t, app, "compromised@example.com", "member")

	for i := 0; i < 3; i++ {
		if err := ContainSender(app, bad.Id, 9, time.Now().UTC()); err != nil {
			t.Fatalf("ContainSender %d: %v", i, err)
		}
	}

	notices, err := app.FindRecordsByFilter("notifications", "user = {:u}", "", 0, 0,
		map[string]any{"u": owner.Id})
	if err != nil {
		t.Fatal(err)
	}
	if len(notices) != 1 {
		t.Errorf("%d notices for one containment, want 1", len(notices))
	}
}
