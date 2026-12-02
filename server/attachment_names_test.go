package mail

import (
	"encoding/base64"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/emersion/go-imap/v2"
)

// A name PocketBase rewrites past recovery: everything after the first dot is
// taken as the extension, and the symbols and case are lost.
const rewrittenName = "Invoice (No. 6700) from Q Entertainment .pdf"

func TestStoreMessage_KeepsTheNameEachFileWasAttachedUnder(t *testing.T) {
	env := setupDraftSendEnv(t)
	thread, err := findOrCreateThread(env.app, env.inbox.Id, "AHA invoice", "", "")
	if err != nil {
		t.Fatal(err)
	}
	record, err := storeMessage(env.app, thread.Id, &storedMessage{
		MessageID:   "<names@example.net>",
		SenderEmail: "holly@example.net",
		Subject:     "AHA invoice",
		TextBody:    "attached",
		Date:        time.Now().UTC().Format(time.RFC3339),
		Attachments: []InboundAttachment{{
			Name:        rewrittenName,
			ContentType: "application/pdf",
			Content:     base64.StdEncoding.EncodeToString([]byte("%PDF-1.4")),
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	saved, err := env.app.FindRecordById("mail_messages", record.Id)
	if err != nil {
		t.Fatal(err)
	}
	stored := saved.GetStringSlice("attachments")
	if len(stored) != 1 {
		t.Fatalf("attachments = %v, want one file", stored)
	}
	if originalAttachmentName(stored[0]) == rewrittenName {
		t.Fatalf("stored name %q is recoverable without the map; the test no longer covers the rewrite", stored[0])
	}
	if got := attachmentName(saved, stored[0]); got != rewrittenName {
		t.Fatalf("attachmentName = %q, want %q", got, rewrittenName)
	}
}

func TestPruneAttachmentNames_DropsTheNamesOfRemovedFiles(t *testing.T) {
	env := setupDraftSendEnv(t)
	draft := seedDraft(t, env.app, env.inbox.Id, "draft", nil)
	keep := attachTestFile(t, draft, "Keep (1).txt")
	drop := attachTestFile(t, draft, "Drop (2).txt")
	if err := env.app.Save(draft); err != nil {
		t.Fatal(err)
	}

	draft.Set("attachments-", []string{drop})
	pruneAttachmentNames(draft)
	if err := env.app.Save(draft); err != nil {
		t.Fatal(err)
	}
	names := readAttachmentNames(draft)
	if len(names) != 1 || names[keep] != "Keep (1).txt" {
		t.Fatalf("attachment_names = %v, want only %s", names, keep)
	}
}

// The sent copy and the provider both get the name the file was attached to
// the draft under, not one rebuilt from its stored name.
func TestSendMessage_ADraftFileKeepsItsAttachedName(t *testing.T) {
	env := setupDraftSendEnv(t)
	draft := seedDraft(t, env.app, env.inbox.Id, "draft", nil)
	stored := attachTestFile(t, draft, rewrittenName)
	draft.Set("has_attachments", true)
	if err := env.app.Save(draft); err != nil {
		t.Fatal(err)
	}

	got, err := draftAttachments(env.app, draft, []string{stored})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Name != rewrittenName || got[0].ContentType != "application/pdf" {
		t.Fatalf("draft attachments = %+v, want %q as application/pdf", got, rewrittenName)
	}

	result, err := sendDraft(env, draft.Id, []string{stored}, nil)
	if err != nil {
		t.Fatal(err)
	}
	sent, err := env.app.FindRecordById("mail_messages", result.MessageRecordID)
	if err != nil {
		t.Fatal(err)
	}
	files := sent.GetStringSlice("attachments")
	if len(files) != 1 || attachmentName(sent, files[0]) != rewrittenName {
		t.Fatalf("sent copy attachment names = %v, want %q", readAttachmentNames(sent), rewrittenName)
	}
}

// An IMAP client opens an attachment by part number and names it from
// BODYSTRUCTURE, so both must describe the file as it was attached.
func TestIMAPFetch_ServesAnAttachmentByPartWithItsAttachedName(t *testing.T) {
	env := seedDestination(t)
	msg, err := env.app.FindFirstRecordByFilter("mail_messages", "thread = {:thread}",
		map[string]any{"thread": env.thread.Id})
	if err != nil {
		t.Fatal(err)
	}
	attachTestFile(t, msg, rewrittenName)
	msg.Set("has_attachments", true)
	if err := env.app.Save(msg); err != nil {
		t.Fatal(err)
	}
	client := dialAddressFolder(t, env.addressFolderEnv)
	selectInbox(t, client)

	part := &imap.FetchItemBodySection{Part: []int{2}, Peek: true}
	msgs, err := client.Fetch(imap.SeqSetNum(1), &imap.FetchOptions{
		BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
		BodySection:   []*imap.FetchItemBodySection{part},
	}).Collect()
	if err != nil {
		t.Fatalf("FETCH: %v", err)
	}
	if len(msgs) != 1 {
		t.Fatalf("FETCH returned %d messages, want 1", len(msgs))
	}

	body, err := base64.StdEncoding.DecodeString(strings.ReplaceAll(string(msgs[0].FindBodySection(part)), "\r\n", ""))
	if err != nil || string(body) != "content of "+rewrittenName {
		t.Fatalf("BODY[2] = %q (%v), want the attachment's bytes", msgs[0].FindBodySection(part), err)
	}

	multi, ok := msgs[0].BodyStructure.(*imap.BodyStructureMultiPart)
	if !ok || len(multi.Children) != 2 {
		t.Fatalf("BODYSTRUCTURE = %#v, want multipart with the body and one file", msgs[0].BodyStructure)
	}
	file, ok := multi.Children[1].(*imap.BodyStructureSinglePart)
	if !ok {
		t.Fatalf("part 2 = %#v, want a single part", multi.Children[1])
	}
	if got := file.Filename(); got != rewrittenName {
		t.Fatalf("part 2 filename = %q, want %q", got, rewrittenName)
	}
	if got := file.MediaType(); got != "application/pdf" {
		t.Fatalf("part 2 type = %q, want application/pdf", got)
	}
}

// attachTestFile queues a file on record under name and returns its stored
// name. The caller saves the record.
func attachTestFile(t *testing.T, record *core.Record, name string) string {
	t.Helper()
	f, err := filesystem.NewFileFromBytes([]byte("content of "+name), name)
	if err != nil {
		t.Fatal(err)
	}
	addAttachment(record, f)
	return f.Name
}
