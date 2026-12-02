package mail

import (
	"context"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

func firstThreadOf(t *testing.T, env *scopeEnv, mailboxID string) *core.Record {
	t.Helper()
	thread, err := env.app.FindFirstRecordByFilter("mail_threads", "mailbox = {:mb}", map[string]any{"mb": mailboxID})
	if err != nil {
		t.Fatal(err)
	}
	return thread
}

func stateRowCount(t *testing.T, app core.App, userID string) int {
	t.Helper()
	rows, err := app.FindRecordsByFilter("mail_thread_state", "user = {:u}", "", 0, 0, map[string]any{"u": userID})
	if err != nil {
		t.Fatal(err)
	}
	return len(rows)
}

func TestMemberBackfill_CreatesReadInboxRows(t *testing.T) {
	t.Parallel()
	env := setupScopeEnv(t)
	thread := firstThreadOf(t, env, env.mbA.Id)
	joiner := newUser(t, env.app, "joiner@example.org")
	seedMember(t, env.app, env.mbA.Id, joiner.Id)

	if err := backfillMemberThreadState(context.Background(), env.app, env.mbA.Id, joiner.Id); err != nil {
		t.Fatal(err)
	}

	state := findThreadState(env.app, thread.Id, joiner.Id)
	if state == nil {
		t.Fatal("no state row for the existing thread")
	}
	if got := state.GetString("folder"); got != "inbox" {
		t.Errorf("folder = %q, want inbox", got)
	}
	if !state.GetBool("is_read") {
		t.Error("is_read = false; a joiner must not get the mailbox's history as unread")
	}
	if got := state.GetString("mailbox"); got != env.mbA.Id {
		t.Errorf("mailbox = %q, want %q", got, env.mbA.Id)
	}
	if got, want := state.GetString("latest_date"), thread.GetString("latest_date"); got != want {
		t.Errorf("latest_date = %q, want the thread's %q", got, want)
	}

	counts, err := env.app.FindRecordById("mail_folder_counts", folderCountsID(joiner.Id, env.mbA.Id))
	if err != nil {
		t.Fatalf("no counts row for the joiner: %v", err)
	}
	if got := counts.GetInt("inbox"); got != 0 {
		t.Errorf("inbox unread = %d, want 0", got)
	}
	if got := counts.GetInt("inbox_total"); got != 1 {
		t.Errorf("inbox_total = %d, want 1", got)
	}
}

func TestMemberBackfill_IsIdempotent(t *testing.T) {
	t.Parallel()
	env := setupScopeEnv(t)
	joiner := newUser(t, env.app, "twice@example.org")
	seedMember(t, env.app, env.mbA.Id, joiner.Id)

	for range 2 {
		if err := backfillMemberThreadState(context.Background(), env.app, env.mbA.Id, joiner.Id); err != nil {
			t.Fatal(err)
		}
	}

	if got := stateRowCount(t, env.app, joiner.Id); got != 1 {
		t.Errorf("joiner has %d state rows after two backfills, want 1", got)
	}
}

func TestMemberBackfill_HookRunsOnMemberCreate(t *testing.T) {
	env := setupScopeEnv(t)
	registerMemberBackfillHooks(env.app)
	thread := firstThreadOf(t, env, env.mbA.Id)
	other := newUser(t, env.app, "hooked@example.org")

	seedMember(t, env.app, env.mbA.Id, other.Id)

	// The backfill runs in a goroutine, so poll for its row.
	deadline := time.Now().Add(2 * time.Second)
	for findThreadState(env.app, thread.Id, other.Id) == nil && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if findThreadState(env.app, thread.Id, other.Id) == nil {
		t.Fatal("no state row 2s after the member was added; the backfill hook did not run")
	}
}

// A backfill job waits in the member job queue. When the person lost access
// before it ran, it must write nothing: a cleanup for that loss can have run
// already, and rows written now would stay with nobody to remove them.
func TestMemberBackfill_SkipsPersonWhoLostAccess(t *testing.T) {
	t.Parallel()
	env := setupScopeEnv(t)
	gone := newUser(t, env.app, "gone@example.org")

	if err := backfillMemberThreadState(context.Background(), env.app, env.mbA.Id, gone.Id); err != nil {
		t.Fatal(err)
	}
	if got := stateRowCount(t, env.app, gone.Id); got != 0 {
		t.Errorf("person with no member row has %d state rows after a backfill, want 0", got)
	}
}

// The race with inbound delivery: the backfill found no row, then inbound
// wrote one before the backfill saved. The shipped schema's unique index
// rejects the save; the backfill must treat that as success.
func TestMemberBackfill_LostRaceIsSuccess(t *testing.T) {
	t.Parallel()
	env := setupScopeEnv(t)
	states, err := env.app.FindCollectionByNameOrId("mail_thread_state")
	if err != nil {
		t.Fatal(err)
	}
	// The shared fixture omits the shipped unique index; the conflict needs it.
	states.AddIndex("idx_mail_thr_state_unique", true, "`thread`, `user`", "")
	if err := env.app.Save(states); err != nil {
		t.Fatal(err)
	}
	// setupScopeEnv gave env.user a row on this thread: the row inbound wrote.
	thread := firstThreadOf(t, env, env.mbA.Id)

	if err := createBackfillState(env.app, thread.Id, env.user.Id); err != nil {
		t.Fatalf("createBackfillState = %v, want nil when the row already exists", err)
	}
	if got := stateRowCount(t, env.app, env.user.Id); got != 2 {
		t.Errorf("user has %d state rows, want 2 (one per seeded mailbox)", got)
	}
}
