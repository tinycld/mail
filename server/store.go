package mail

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
	"tinycld.org/core/appstate"
	"tinycld.org/core/logging"
)

var storeLog = logging.ForPackage("mail")

// noSubject is the subject shown for, and stored on, a thread whose messages
// have none. mail_threads.subject is required, so a thread cannot be blank.
const noSubject = "(no subject)"

// findOrCreateThread finds an existing thread or creates a new one.
// Thread matching priority:
//  1. In-Reply-To header → match against mail_messages.message_id in the same mailbox
//  2. References header → match any referenced message_id in the same mailbox
//  3. Subject prefix match (Re:, Fwd:) → match by normalized subject in the same mailbox
func findOrCreateThread(app core.App, mailboxID, subject, inReplyTo, references string) (*core.Record, error) {
	// 1. Match by In-Reply-To
	if inReplyTo != "" {
		thread, err := findThreadByMessageID(app, mailboxID, inReplyTo)
		if err == nil && thread != nil {
			return thread, nil
		}
	}

	// 2. Match by References (check each, most recent first)
	if references != "" {
		refs := strings.Fields(references)
		for i := len(refs) - 1; i >= 0; i-- {
			thread, err := findThreadByMessageID(app, mailboxID, refs[i])
			if err == nil && thread != nil {
				return thread, nil
			}
		}
	}

	// 3. Match by normalized subject
	normalized := normalizeSubject(subject)
	// A placeholder is not a subject: matching on it would merge unrelated
	// messages that merely both lack one.
	if normalized != subject && normalized != "" && normalized != noSubject {
		threads, err := app.FindRecordsByFilter(
			"mail_threads",
			"mailbox = {:mailbox} && subject = {:subject}",
			"-latest_date",
			1,
			0,
			map[string]any{"mailbox": mailboxID, "subject": normalized},
		)
		if err == nil && len(threads) > 0 {
			return threads[0], nil
		}
	}

	// 4. Create new thread
	collection, err := app.FindCollectionByNameOrId("mail_threads")
	if err != nil {
		return nil, fmt.Errorf("mail_threads collection not found: %w", err)
	}
	thread := core.NewRecord(collection)
	thread.Set("mailbox", mailboxID)
	threadSubject := normalized
	if threadSubject == "" {
		threadSubject = noSubject
	}
	thread.Set("subject", threadSubject)
	thread.Set("snippet", "")
	thread.Set("message_count", 0)
	thread.Set("latest_date", time.Now().UTC().Format(time.RFC3339))
	thread.Set("participants", "[]")
	if err := app.Save(thread); err != nil {
		return nil, fmt.Errorf("failed to create thread: %w", err)
	}

	return thread, nil
}

// normalizeMessageID returns a Message-ID in the one form this package stores
// and looks up: trimmed and wrapped in angle brackets ("<id@host>"). Each
// source hands it over differently — go-message's parser strips the
// brackets, provider webhooks and In-Reply-To headers keep them — and an
// exact-match lookup between two forms of the same ID silently misses, which
// is how an IMAP client's APPENDed copy of a sent message was stored twice.
func normalizeMessageID(messageID string) string {
	id := strings.Trim(strings.TrimSpace(messageID), "<>")
	if id == "" {
		return ""
	}
	return "<" + id + ">"
}

// bareMessageID strips the angle brackets for APIs that add their own
// (go-message's SetMessageID, go-imap's envelope writer); passing them the
// stored form emits "<<id@host>>".
func bareMessageID(messageID string) string {
	return strings.Trim(strings.TrimSpace(messageID), "<>")
}

// findMessageInMailbox returns an existing mail_messages record (and its
// thread) when one with the given Message-ID already exists in the given
// mailbox. Returns (nil, nil, nil) when no match exists or messageID is
// empty (an empty Message-ID would falsely collapse unrelated messages).
// Used to dedup the SMTP-submission + IMAP-APPEND-to-Sent collision: most
// IMAP clients append a copy of a sent message to the Sent folder after
// SMTP submission, and without this check we'd store both copies. Inbound
// delivery uses it too, so a retry after a partial fan-out skips the inboxes
// that already stored.
//
// The lookup is scoped to the mailbox: one message delivered to many inboxes
// has a row with the same Message-ID in each, and a capped search over all of
// them could miss this mailbox's row. Any error but "no row" is returned.
func findMessageInMailbox(app core.App, mailboxID, messageID string) (*core.Record, *core.Record, error) {
	messageID = normalizeMessageID(messageID)
	if messageID == "" || mailboxID == "" {
		return nil, nil, nil
	}
	msg, err := app.FindFirstRecordByFilter(
		"mail_messages",
		"message_id = {:messageID} && thread.mailbox = {:mailbox}",
		map[string]any{"messageID": messageID, "mailbox": mailboxID},
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, fmt.Errorf("find message %s in mailbox %s: %w", messageID, mailboxID, err)
	}
	thread, err := app.FindRecordById("mail_threads", msg.GetString("thread"))
	if err != nil {
		return nil, nil, fmt.Errorf("thread of message %s: %w", msg.Id, err)
	}
	return msg, thread, nil
}

func findThreadByMessageID(app core.App, mailboxID, messageID string) (*core.Record, error) {
	messageID = normalizeMessageID(messageID)
	if messageID == "" {
		return nil, fmt.Errorf("empty message_id")
	}
	messages, err := app.FindRecordsByFilter(
		"mail_messages",
		"message_id = {:messageID}",
		"",
		1,
		0,
		map[string]any{"messageID": messageID},
	)
	if err != nil || len(messages) == 0 {
		return nil, fmt.Errorf("no message found with message_id %s", messageID)
	}

	threadID := messages[0].GetString("thread")
	thread, err := app.FindRecordById("mail_threads", threadID)
	if err != nil {
		return nil, err
	}

	// Verify the thread belongs to the target mailbox
	if thread.GetString("mailbox") != mailboxID {
		return nil, fmt.Errorf("thread belongs to a different mailbox")
	}

	return thread, nil
}

// storeMessage creates a mail_messages record with body_html stored as a file.
func storeMessage(app core.App, threadID string, msg *storedMessage) (*core.Record, error) {
	collection, err := app.FindCollectionByNameOrId("mail_messages")
	if err != nil {
		return nil, fmt.Errorf("mail_messages collection not found: %w", err)
	}

	record := core.NewRecord(collection)
	record.Set("thread", threadID)
	record.Set("message_id", normalizeMessageID(msg.MessageID))
	record.Set("in_reply_to", normalizeMessageID(msg.InReplyTo))
	if msg.ProviderMessageID != "" {
		record.Set("provider_message_id", msg.ProviderMessageID)
	}
	if msg.Alias != "" {
		record.Set("alias", msg.Alias)
	}
	if msg.DeliveredTo != "" {
		record.Set("delivered_to", msg.DeliveredTo)
	}
	if msg.SentFrom != "" {
		record.Set("sent_from", msg.SentFrom)
	}
	if msg.SentBy != "" {
		record.Set("sent_by", msg.SentBy)
	}
	record.Set("sender_name", msg.SenderName)
	record.Set("sender_email", msg.SenderEmail)
	record.Set("date", msg.Date)
	record.Set("subject", msg.Subject)
	snippetSource := msg.StrippedReply
	if snippetSource == "" {
		snippetSource = msg.TextBody
	}
	record.Set("snippet", truncateSnippet(snippetSource, 200))
	record.Set("has_attachments", len(msg.Attachments) > 0)
	record.Set("is_auto_submitted", isAutoSubmitted(msg.Headers))

	totalSize := int64(len(msg.HTMLBody))
	for _, att := range msg.Attachments {
		totalSize += att.Size
	}
	record.Set("total_size", totalSize)

	deliveryStatus := msg.DeliveryStatus
	if deliveryStatus == "" {
		deliveryStatus = "sending"
	}
	record.Set("delivery_status", deliveryStatus)
	if msg.BounceReason != "" {
		// Cap at 500 chars to match the bounce_reason field's schema limit
		// (enforced in endpoints_bounce.go for webhook-driven bounces).
		reason := msg.BounceReason
		if len([]rune(reason)) > 500 {
			reason = string([]rune(reason)[:500])
		}
		record.Set("bounce_reason", reason)
	}

	// Markup with no content (an empty <body>) sanitizes to nothing, and
	// PocketBase cannot store an empty file; the text body stands in for it.
	if sanitized := sanitizeEmailHTML(msg.HTMLBody); sanitized != "" {
		htmlFile, err := filesystem.NewFileFromBytes([]byte(sanitized), "body.html")
		if err != nil {
			return nil, fmt.Errorf("failed to create body_html file: %w", err)
		}
		record.Set("body_html", htmlFile)
	}

	for _, att := range msg.Attachments {
		decoded, err := base64.StdEncoding.DecodeString(att.Content)
		if err != nil {
			app.Logger().Warn("failed to decode attachment",
				"name", att.Name, "error", err)
			continue
		}
		f, err := filesystem.NewFileFromBytes(decoded, att.Name)
		if err != nil {
			app.Logger().Warn("failed to create attachment file",
				"name", att.Name, "error", err)
			continue
		}
		addAttachment(record, f)
	}

	toJSON, err := json.Marshal(msg.To)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal recipients_to: %w", err)
	}
	record.Set("recipients_to", string(toJSON))

	ccJSON, err := json.Marshal(msg.Cc)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal recipients_cc: %w", err)
	}
	record.Set("recipients_cc", string(ccJSON))

	bccJSON, err := json.Marshal(msg.Bcc)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal recipients_bcc: %w", err)
	}
	record.Set("recipients_bcc", string(bccJSON))

	// Mark as recently indexed so the record hook skips re-indexing
	recentlyIndexed.Store(appstate.Scoped(app, record.Id), true)

	if err := app.Save(record); err != nil {
		recentlyIndexed.Delete(appstate.Scoped(app, record.Id))
		return nil, fmt.Errorf("failed to store message: %w", err)
	}

	// Not fatal: the message is stored, and a missing key only leaves the
	// thread out of one address view.
	if err := addAddressKeys(app, threadID, msg.DeliveredTo, msg.SentFrom); err != nil {
		storeLog.Warn("recording the thread's addresses failed", "thread", threadID, "message", record.Id, "error", err)
	}

	// Build cid → stored-filename map for inline images. Stored as JSON on
	// the message so the client can resolve <img src="cid:foo"> against
	// pb.files.getURL at render time. Doing the resolution client-side
	// keeps the URL host correct under every deployment (dev, test, prod
	// can serve PB on different hosts than the web app).
	cidMap := buildCIDMap(msg.Attachments, record.GetStringSlice("attachments"))
	if len(cidMap) > 0 {
		cidJSON, err := json.Marshal(cidMap)
		if err == nil {
			record.Set("cid_map", string(cidJSON))
			recentlyIndexed.Store(appstate.Scoped(app, record.Id), true)
			if err := app.Save(record); err != nil {
				recentlyIndexed.Delete(appstate.Scoped(app, record.Id))
				app.Logger().Warn("failed to save cid_map", "messageID", record.Id, "error", err)
			}
		}
	}

	// Index in FTS — done inline so we have access to full TextBody + attachments
	attachmentText := extractTextFromAttachments(msg.Attachments)
	syncMessageToFTS(app, record.Id, msg, attachmentText)

	return record, nil
}

// storedMessage is the internal representation passed to storeMessage.
type storedMessage struct {
	MessageID string
	// ProviderMessageID is the outbound provider's own id for the send, which
	// its delivery and bounce notifications report back. Postmark's differs
	// from the Message-ID header; empty for anything not sent by us.
	ProviderMessageID string
	InReplyTo         string
	Alias             string
	// DeliveredTo is the mail_addresses row an inbound copy arrived through;
	// SentFrom is the row an outgoing message was sent as. Empty when unknown.
	DeliveredTo string
	SentFrom    string
	// SentBy is the user who sent this message. Empty for inbound mail and
	// for anything stored before the sent_by migration — a reader must treat
	// "" as unknown, never as a claim about who sent it. The shared mailbox
	// means SenderEmail cannot answer this.
	SentBy         string
	References     string
	SenderName     string
	SenderEmail    string
	To             []Recipient
	Cc             []Recipient
	Bcc            []Recipient // sender's own stored copy only — never in delivered headers
	Date           string
	Subject        string
	HTMLBody       string
	TextBody       string
	StrippedReply  string
	Attachments    []InboundAttachment
	DeliveryStatus string // "sending", "sent", "delivered", "bounced", "spam_complaint", "draft"
	BounceReason   string // only populated when DeliveryStatus == "bounced"
	// Headers are the message's top-level header fields as received or sent.
	// They are not stored as such; storeMessage reads the flags it derives
	// from them (is_auto_submitted), so every path that stores a message
	// derives them the same way.
	Headers []Header
}

// updateThreadMetadata updates the thread's snippet, latest_date, message_count, and participants.
//
// It loads its own copy of the thread. Callers load the thread before
// storeMessage, and storeMessage and the message hooks save it after that
// (address_keys, has_draft, has_attachments). A save of the caller's copy
// would write those stale values back, and realtime broadcasts the saved
// record as it is, so clients would get them even where the database did not.
func updateThreadMetadata(app core.App, threadID, senderName, senderEmail, snippet, date string) error {
	thread, err := app.FindRecordById("mail_threads", threadID)
	if err != nil {
		return fmt.Errorf("thread for metadata: %w", err)
	}
	count := thread.GetInt("message_count") + 1
	thread.Set("message_count", count)
	thread.Set("snippet", truncateSnippet(snippet, 200))
	thread.Set("latest_date", date)

	// Merge sender into participants list
	var participants []Recipient
	existing := thread.GetString("participants")
	if existing != "" {
		_ = json.Unmarshal([]byte(existing), &participants)
	}

	found := false
	for _, p := range participants {
		if strings.EqualFold(p.Email, senderEmail) {
			found = true
			break
		}
	}
	if !found {
		participants = append(participants, Recipient{Name: senderName, Email: senderEmail})
		pJSON, err := json.Marshal(participants)
		if err != nil {
			return fmt.Errorf("failed to marshal participants: %w", err)
		}
		thread.Set("participants", string(pJSON))
	}

	if err := app.Save(thread); err != nil {
		return fmt.Errorf("failed to update thread: %w", err)
	}
	return nil
}

// findThreadState returns the per-user mail_thread_state row for a thread, or
// nil when the user has none yet.
func findThreadState(app core.App, threadID, userID string) *core.Record {
	records, err := app.FindRecordsByFilter(
		"mail_thread_state",
		"thread = {:thread} && user = {:user}",
		"",
		1,
		0,
		map[string]any{"thread": threadID, "user": userID},
	)
	if err != nil || len(records) == 0 {
		return nil
	}
	return records[0]
}

// newThreadState builds an unsaved mail_thread_state row with the defaults a
// freshly-tracked thread starts from. Callers set the fields they care about
// before saving.
func newThreadState(app core.App, threadID, userID string) (*core.Record, error) {
	collection, err := app.FindCollectionByNameOrId("mail_thread_state")
	if err != nil {
		return nil, fmt.Errorf("mail_thread_state collection not found: %w", err)
	}
	record := core.NewRecord(collection)
	record.Set("thread", threadID)
	record.Set("user", userID)
	record.Set("folder", "inbox")
	record.Set("is_read", false)
	record.Set("is_starred", false)
	return record, nil
}

// ensureThreadState creates or updates a mail_thread_state record for a user,
// setting folder and read state together.
//
// Callers that mean to change only one of the two must not use this — see
// setThreadFolder / setThreadRead, which leave the other field alone.
func ensureThreadState(app core.App, threadID, userID, folder string, isRead bool) error {
	return setThreadStateFields(context.Background(), app, threadID, userID, map[string]any{
		"folder":  folder,
		"is_read": isRead,
	})
}

// setThreadFolder moves a thread into a folder for one user, preserving that
// user's read/starred state.
//
// ensureThreadState would reset is_read as a side effect, which is wrong for
// a move: filing a message somewhere says nothing about whether it was read.
func setThreadFolder(app core.App, threadID, userID, folder string) error {
	return setThreadStateField(context.Background(), app, threadID, userID, "folder", folder)
}

// errThreadStateUnchanged is returned by a modifyThreadState callback that has
// nothing to write, so the row is not saved.
var errThreadStateUnchanged = errors.New("thread state unchanged")

// modifyThreadState is the one way server code changes a user's state row. The
// read and the save share one transaction: a save writes every column, so a row
// read on its own and saved later writes away whatever another server writer
// (rule star, AI archive, an IMAP flag, address_keys propagation after delivery)
// saved in between. All writes share one connection, so nothing commits between
// the read and the save. With createIfMissing a user without a row gets one in
// the Inbox (the callback sees it as IsNew); without it a missing row is left
// alone. The save is bound to ctx, so a rule action that timed out or was
// cancelled at terminate does not write.
func modifyThreadState(
	ctx context.Context,
	app core.App,
	threadID, userID string,
	createIfMissing bool,
	mutate func(txApp core.App, state *core.Record) error,
) error {
	return app.RunInTransaction(func(txApp core.App) error {
		record := findThreadState(txApp, threadID, userID)
		if record == nil {
			if !createIfMissing {
				return nil
			}
			var err error
			record, err = newThreadState(txApp, threadID, userID)
			if err != nil {
				return err
			}
		}
		if err := mutate(txApp, record); err != nil {
			if errors.Is(err, errThreadStateUnchanged) {
				return nil
			}
			return err
		}
		return txApp.SaveWithContext(ctx, record)
	})
}

// setThreadStateFields sets the given fields of a user's state row for a
// thread, creating the row in the Inbox when the user has none yet, and leaves
// the row's other fields alone.
func setThreadStateFields(ctx context.Context, app core.App, threadID, userID string, fields map[string]any) error {
	return modifyThreadState(ctx, app, threadID, userID, true, func(_ core.App, state *core.Record) error {
		for field, value := range fields {
			state.Set(field, value)
		}
		return nil
	})
}

// setThreadStateField sets one field; see setThreadStateFields.
func setThreadStateField(ctx context.Context, app core.App, threadID, userID, field string, value any) error {
	return setThreadStateFields(ctx, app, threadID, userID, map[string]any{field: value})
}

// threadStateOrNew returns the user's state row for the thread, or a new
// unsaved one in the Inbox when the user has none yet.
func threadStateOrNew(app core.App, threadID, userID string) (*core.Record, error) {
	if record := findThreadState(app, threadID, userID); record != nil {
		return record, nil
	}
	return newThreadState(app, threadID, userID)
}

// addThreadLabel gives one user's state row of a thread the label, the way
// the web UI writes labels (a label_assignments row on mail_thread_state), so
// the label shows there at once. The thread stays in its folder. A second
// call with the same label changes nothing.
func addThreadLabel(app core.App, threadID, userID, labelID string) error {
	state, err := threadStateOrNew(app, threadID, userID)
	if err != nil {
		return err
	}
	if state.IsNew() {
		if err := app.Save(state); err != nil {
			return err
		}
	}

	existing, err := app.FindRecordsByFilter(
		"label_assignments",
		`label = {:label} && record_id = {:recordId} && collection = "mail_thread_state" && user = {:user}`,
		"",
		1,
		0,
		map[string]any{"label": labelID, "recordId": state.Id, "user": userID},
	)
	if err != nil {
		return fmt.Errorf("label assignment lookup: %w", err)
	}
	if len(existing) > 0 {
		return nil
	}

	collection, err := app.FindCollectionByNameOrId("label_assignments")
	if err != nil {
		return fmt.Errorf("label_assignments collection not found: %w", err)
	}
	record := core.NewRecord(collection)
	record.Set("label", labelID)
	record.Set("record_id", state.Id)
	record.Set("collection", "mail_thread_state")
	record.Set("user", userID)
	return app.Save(record)
}

// isOutgoingMessage reports whether a stored message is one this mailbox sent.
// sent_by is empty on messages stored before it existed, so an outgoing
// delivery status also counts; inbound mail is "delivered", or "sending"
// (storeMessage's default) when the webhook stored it.
func isOutgoingMessage(msg *core.Record) bool {
	if msg.GetString("sent_by") != "" {
		return true
	}
	switch msg.GetString("delivery_status") {
	case "sent", "bounced", "spam_complaint":
		return true
	}
	return false
}

// isReceivedMessage reports whether a stored message came in from outside:
// neither a draft nor one this mailbox sent.
func isReceivedMessage(msg *core.Record) bool {
	return msg.GetString("delivery_status") != "draft" && !isOutgoingMessage(msg)
}

// threadHasReceivedMessage reports whether a thread holds any inbound message.
func threadHasReceivedMessage(app core.App, threadID string) bool {
	messages, err := app.FindRecordsByFilter("mail_messages", "thread = {:thread}", "", 0, 0,
		map[string]any{"thread": threadID})
	if err != nil {
		return false
	}
	for _, msg := range messages {
		if isReceivedMessage(msg) {
			return true
		}
	}
	return false
}

// markThreadSent records that a user sent a message in a thread, which is what
// puts the thread in their Sent view.
//
// It never moves a filed thread: replying to a conversation in the Inbox
// keeps it in the Inbox (moving it to 'sent' is how received mail ended up
// visible only in All Mail). A thread with no state row yet is one the user
// started, so it is filed under 'sent' to keep it out of the Inbox until
// someone replies.
//
// 'drafts' is not a filing: saving a reply draft moves its whole thread
// there, and once the draft is sent the thread has to go back to where a
// conversation belongs — the Inbox when someone wrote to the user, Sent when
// the user started it.
func markThreadSent(app core.App, threadID, userID string) error {
	err := modifyThreadState(context.Background(), app, threadID, userID, true, func(txApp core.App, record *core.Record) error {
		switch {
		case record.IsNew():
			record.Set("folder", "sent")
		case record.GetString("folder") == "drafts":
			if threadHasReceivedMessage(txApp, threadID) {
				record.Set("folder", "inbox")
			} else {
				record.Set("folder", "sent")
			}
		}
		record.Set("is_sent", true)
		record.Set("is_read", true)
		return nil
	})
	if err != nil {
		return err
	}
	// The send has already happened (or the IMAP APPEND is being stored), so
	// a co-member's Sent view lagging is not worth failing the sender's
	// operation over: an error here would turn a delivered send into a 500 or
	// roll back the APPEND.
	if err := markThreadSentForCoMembers(app, threadID, userID); err != nil {
		storeLog.Warn("marking co-members' rows sent failed", "thread", threadID, "error", err)
	}
	return nil
}

func markThreadSentForCoMembers(app core.App, threadID, senderID string) error {
	thread, err := app.FindRecordById("mail_threads", threadID)
	if err != nil {
		return fmt.Errorf("thread for sent marking: %w", err)
	}
	return markThreadSentForMembers(app, thread, senderID)
}

// markThreadSentForMembers flags the thread sent on every other member's
// state row. The list reads only the caller's own rows, so a shared mailbox's
// Sent view can show the team's outbound mail only if each member's row says
// so. A member's filing and read state are theirs and are left alone; a
// member with no row yet gets one filed the way markThreadSent files a new
// thread. One member's failed save does not stop the others from being
// marked; every failure is returned joined.
func markThreadSentForMembers(app core.App, thread *core.Record, senderID string) error {
	members, err := getMailboxMembers(app, thread.GetString("mailbox"))
	if err != nil {
		return err
	}
	var errs []error
	for _, member := range members {
		userID := member.GetString("user")
		if userID == senderID {
			continue
		}
		err := modifyThreadState(context.Background(), app, thread.Id, userID, true, func(txApp core.App, record *core.Record) error {
			if record.IsNew() {
				if threadHasReceivedMessage(txApp, thread.Id) {
					record.Set("folder", "inbox")
				} else {
					record.Set("folder", "sent")
				}
			} else if record.GetBool("is_sent") {
				return errThreadStateUnchanged
			}
			record.Set("is_sent", true)
			return nil
		})
		if err != nil {
			errs = append(errs, fmt.Errorf("member %s: %w", userID, err))
		}
	}
	return errors.Join(errs...)
}

// setThreadRead sets a thread's read state for one user, preserving the
// folder that user has it filed under (see setThreadFolder for the converse).
func setThreadRead(app core.App, threadID, userID string, isRead bool) error {
	return setThreadStateField(context.Background(), app, threadID, userID, "is_read", isRead)
}

// setThreadStarred sets a thread's starred state for one user, preserving the
// folder and read state (see setThreadFolder for the same reasoning).
func setThreadStarred(app core.App, threadID, userID string, isStarred bool) error {
	return setThreadStateField(context.Background(), app, threadID, userID, "is_starred", isStarred)
}

// findMailDomains looks a domain up with the normalization every address
// lookup shares, so "Acme.COM " and "acme.com" are one domain.
func findMailDomains(app core.App, domainStr string) ([]*core.Record, error) {
	return app.FindRecordsByFilter(
		"mail_domains",
		"domain = {:domain}",
		"",
		1,
		0,
		map[string]any{"domain": strings.ToLower(strings.TrimSpace(domainStr))},
	)
}

// mailDomainHosted reports whether the domain is a row in mail_domains. A
// failed lookup counts as hosted, so the recipient lookup that follows meets
// the same database error and defers the message (451) rather than claiming
// this server does not host the domain.
func mailDomainHosted(app core.App, domainStr string) bool {
	domains, err := findMailDomains(app, domainStr)
	return err != nil || len(domains) > 0
}

// getMailboxMembers returns one member row per person of a mailbox. A person
// can hold several rows: a direct row and one derived row per group that is a
// member (mailbox_member_groups.go). Each person is one member, so only the
// row with the highest role is kept. A grant row has no user and is no person,
// so it is left out. There is no row limit: a group can bring in any number
// of people.
func getMailboxMembers(app core.App, mailboxID string) ([]*core.Record, error) {
	rows, err := app.FindRecordsByFilter(
		"mail_mailbox_members",
		"mailbox = {:mailbox} && user != ''",
		"",
		0,
		0,
		map[string]any{"mailbox": mailboxID},
	)
	if err != nil {
		return nil, err
	}
	byUser := make(map[string]int, len(rows))
	members := make([]*core.Record, 0, len(rows))
	for _, row := range rows {
		userID := row.GetString("user")
		i, seen := byUser[userID]
		if !seen {
			byUser[userID] = len(members)
			members = append(members, row)
			continue
		}
		if row.GetString("role") == "owner" && members[i].GetString("role") != "owner" {
			members[i] = row
		}
	}
	return members, nil
}

// normalizeSubject strips Re:, Fwd:, etc. prefixes for thread matching.
func normalizeSubject(subject string) string {
	s := strings.TrimSpace(subject)
	for {
		lower := strings.ToLower(s)
		trimmed := false
		for _, prefix := range []string{"re:", "fwd:", "fw:"} {
			if strings.HasPrefix(lower, prefix) {
				s = strings.TrimSpace(s[len(prefix):])
				trimmed = true
			}
		}
		if !trimmed {
			break
		}
	}
	return s
}

func truncateSnippet(text string, maxLen int) string {
	text = strings.TrimSpace(text)
	runes := []rune(text)
	if len(runes) <= maxLen {
		return text
	}
	return string(runes[:maxLen-3]) + "..."
}
