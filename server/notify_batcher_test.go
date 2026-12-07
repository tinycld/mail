package mail

import (
	"fmt"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// The deep link every mail notification carries. NotificationDrawer pushes a
// stored url at the router verbatim, so an unprefixed value lands the reader on
// +not-found rather than the inbox — and nothing else in this package would
// catch that, since the constant is only ever read into a record field.
//
// Pinned as a literal on purpose: rebuilding it from approutes.Href here would
// assert the helper against itself and pass even if the prefix silently moved.
func TestMailNotificationURL(t *testing.T) {
	t.Parallel()
	if mailNotificationURL != "/a/mail" {
		t.Errorf("mailNotificationURL = %q, want %q", mailNotificationURL, "/a/mail")
	}
}

// In "important only" mode, mail from an unknown sender still leaves a silent
// notification row, but only if the user has not turned new-message
// notifications off: the switch must mean the same in both modes.
func TestFilterImportantMail_HonoursMute(t *testing.T) {
	t.Parallel()
	app := newRealSchemaApp(t)
	items := []pendingMail{{sender: "Zed", senderEmail: "zed@example.com", subject: "hi"}}

	countFor := func(userID string) int {
		rows, err := app.FindRecordsByFilter("notifications", "user = {:u}", "", 0, 0, map[string]any{"u": userID})
		if err != nil {
			t.Fatal(err)
		}
		return len(rows)
	}

	muted := saveRealRecord(t, app, "users", map[string]any{
		"email": "muted@example.org", "username": "muted", "name": "Muted", "role": "member",
	})
	saveRealRecord(t, app, "user_preferences", map[string]any{
		"user": muted.Id, "app": "notifications", "key": "preferences",
		"value": map[string]any{"mail_new_message": false},
	})
	filterImportantMail(app, muted.Id, items)
	if n := countFor(muted.Id); n != 0 {
		t.Errorf("a user who muted new-message notifications got %d silent rows, want 0", n)
	}

	listening := saveRealRecord(t, app, "users", map[string]any{
		"email": "listening@example.org", "username": "listening", "name": "Listening", "role": "member",
	})
	filterImportantMail(app, listening.Id, items)
	if n := countFor(listening.Id); n != 1 {
		t.Errorf("a user with notifications on got %d silent rows, want 1", n)
	}
}

func TestStillInInbox(t *testing.T) {
	env := setupActionEnv(t, "notify-folder.test", "mb_notify_fold1")
	if err := ensureThreadState(env.app, env.threadID, env.alice, "inbox", false); err != nil {
		t.Fatal(err)
	}
	archived := newTestThread(t, env.app, env.mailboxID, "archived")
	if err := ensureThreadState(env.app, archived.Id, env.alice, "archive", false); err != nil {
		t.Fatal(err)
	}
	got := stillInInbox(env.app, env.alice, []pendingMail{
		{subject: "keep", threadID: env.threadID},
		{subject: "drop", threadID: archived.Id},
		{subject: "no thread"},
	})
	if len(got) != 2 || got[0].subject != "keep" || got[1].subject != "no thread" {
		t.Fatalf("got %+v", got)
	}
}

// A sender must not get a "New mail" push about their own reply or draft,
// so only a received message is buffered. mail_messages has no direction
// field: delivery_status and sent_by are what mark a row as outgoing.
func TestBufferMailNotification_OnlyReceivedMessages(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name       string
		status     string
		sentBy     string
		wantBuffer bool
	}{
		{name: "inbound webhook", status: "sending", wantBuffer: true},
		{name: "imap append to inbox", status: "delivered", wantBuffer: true},
		{name: "draft", status: "draft", wantBuffer: false},
		{name: "sent", status: "sent", sentBy: "user_alice_0000", wantBuffer: false},
		{name: "bounced send", status: "bounced", sentBy: "user_alice_0000", wantBuffer: false},
		{name: "sent before sent_by existed", status: "sent", wantBuffer: false},
	}
	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := setupActionEnv(t, fmt.Sprintf("notify-dir-%d.test", i), fmt.Sprintf("mb_notify_dir%d", i))
			messages, err := env.app.FindCollectionByNameOrId("mail_messages")
			if err != nil {
				t.Fatal(err)
			}
			msg := core.NewRecord(messages)
			msg.Set("thread", env.threadID)
			msg.Set("subject", tc.name)
			msg.Set("sender_email", "alice@example.test")
			msg.Set("delivery_status", tc.status)
			msg.Set("sent_by", tc.sentBy)

			bufferMailNotification(env.app, msg)

			_, buffered := mailBufferFor(env.app).Load(env.alice)
			if buffered != tc.wantBuffer {
				t.Fatalf("buffered = %v, want %v", buffered, tc.wantBuffer)
			}
		})
	}
}
