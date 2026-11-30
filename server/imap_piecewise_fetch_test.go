package mail

import (
	"bytes"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	gomail "github.com/emersion/go-message/mail"
)

// fetchSection runs one FETCH command for one body section of message 1, as
// a mail app does when it downloads a message in pieces.
func fetchSection(t *testing.T, client *imapclient.Client, section *imap.FetchItemBodySection) []byte {
	t.Helper()
	msgs, err := client.Fetch(imap.SeqSetNum(1), &imap.FetchOptions{
		BodySection: []*imap.FetchItemBodySection{section},
	}).Collect()
	if err != nil {
		t.Fatalf("FETCH: %v", err)
	}
	if len(msgs) != 1 {
		t.Fatalf("FETCH returned %d messages, want 1", len(msgs))
	}
	return msgs[0].FindBodySection(section)
}

// Apple Mail downloads a large message as its header, then its text in
// chunks, each in its own FETCH command, and joins the pieces. Every piece
// must come from the same message, or the header names a part boundary the
// text does not use and the app shows the whole message, attachment
// included, as plain text.
func TestIMAPFetch_AMessageFetchedInPiecesJoinsIntoOneMessage(t *testing.T) {
	env := seedDestination(t)
	msg, err := env.app.FindFirstRecordByFilter("mail_messages", "thread = {:thread}",
		map[string]any{"thread": env.thread.Id})
	if err != nil {
		t.Fatal(err)
	}
	stored := attachTestFile(t, msg, rewrittenName)
	msg.Set("has_attachments", true)
	if err := env.app.Save(msg); err != nil {
		t.Fatal(err)
	}
	client := dialAddressFolder(t, env.addressFolderEnv)
	selectInbox(t, client)

	header := fetchSection(t, client, &imap.FetchItemBodySection{
		Specifier: imap.PartSpecifierHeader, Peek: true,
	})
	const chunk = 64
	var text []byte
	for offset := int64(0); ; offset += chunk {
		piece := fetchSection(t, client, &imap.FetchItemBodySection{
			Specifier: imap.PartSpecifierText, Peek: true,
			Partial: &imap.SectionPartial{Offset: offset, Size: chunk},
		})
		text = append(text, piece...)
		if len(piece) < chunk {
			break
		}
	}
	joined := append(append([]byte{}, header...), text...)

	r, err := gomail.CreateReader(bytes.NewReader(joined))
	if err != nil {
		t.Fatalf("the joined message does not parse: %v\n%s", err, joined)
	}
	var file *gomail.AttachmentHeader
	var fileBody []byte
	parts := 0
	for {
		p, err := r.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("reading part %d of the joined message: %v\n%s", parts+1, err, joined)
		}
		parts++
		if h, ok := p.Header.(*gomail.AttachmentHeader); ok {
			file = h
			if fileBody, err = io.ReadAll(p.Body); err != nil {
				t.Fatal(err)
			}
		}
	}
	if file == nil {
		t.Fatalf("the joined message has %d parts and no attachment:\n%s", parts, joined)
	}
	if name, err := file.Filename(); err != nil || name != rewrittenName {
		t.Fatalf("attachment filename = %q (%v), want %q", name, err, rewrittenName)
	}
	if want := "content of " + rewrittenName; string(fileBody) != want {
		t.Fatalf("attachment %s body = %q, want %q", stored, fileBody, want)
	}
}

// The parts of a message are separated by boundaries, so two builds of the
// same row must use the same ones: each FETCH builds the message again.
func TestBuildRFC5322_TheSameRowBuildsTheSameBytes(t *testing.T) {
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

	first, err := buildRFC5322(env.app, msg)
	if err != nil {
		t.Fatal(err)
	}
	second, err := buildRFC5322(env.app, msg)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first, second) {
		t.Fatalf("two builds differ:\n--- first\n%s\n--- second\n%s", first, second)
	}
	if !strings.Contains(string(first), "Content-Disposition: attachment") {
		t.Fatalf("the file is not marked as an attachment:\n%s", first)
	}
}

// A message's Date header and INTERNALDATE are its stored date, not the time
// it was fetched. PocketBase writes "2026-10-01 09:00:00.000Z", which an
// RFC 3339 parse rejects.
func TestIMAPFetch_ReportsTheStoredDate(t *testing.T) {
	env := seedDestination(t)
	client := dialAddressFolder(t, env.addressFolderEnv)
	selectInbox(t, client)

	header := &imap.FetchItemBodySection{Specifier: imap.PartSpecifierHeader, Peek: true}
	msgs, err := client.Fetch(imap.SeqSetNum(1), &imap.FetchOptions{
		InternalDate: true,
		BodySection:  []*imap.FetchItemBodySection{header},
	}).Collect()
	if err != nil {
		t.Fatalf("FETCH: %v", err)
	}
	if len(msgs) != 1 {
		t.Fatalf("FETCH returned %d messages, want 1", len(msgs))
	}
	want := time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)
	if !msgs[0].InternalDate.Equal(want) {
		t.Errorf("INTERNALDATE = %v, want %v", msgs[0].InternalDate, want)
	}
	if got := string(msgs[0].FindBodySection(header)); !strings.Contains(got, "Date: Thu, 01 Oct 2026 09:00:00 +0000") {
		t.Errorf("Date header is not the stored date:\n%s", got)
	}
}
