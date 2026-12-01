package mail

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"path/filepath"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/emersion/go-message"
	gomail "github.com/emersion/go-message/mail"
)

// buildRFC5322 constructs a complete RFC 5322 message from a PocketBase
// mail_messages record. Handles multipart/alternative (HTML + text fallback)
// and MIME attachments.
func buildRFC5322(app core.App, record *core.Record) ([]byte, error) {
	var buf bytes.Buffer

	// Build header
	var h gomail.Header
	h.SetDate(messageDate(record))
	h.SetSubject(record.GetString("subject"))
	h.SetMessageID(bareMessageID(record.GetString("message_id")))

	if inReplyTo := record.GetString("in_reply_to"); inReplyTo != "" {
		h.Set("In-Reply-To", inReplyTo)
		h.Set("References", inReplyTo)
	}

	senderName := record.GetString("sender_name")
	senderEmail := record.GetString("sender_email")
	h.SetAddressList("From", []*gomail.Address{{
		Name:    senderName,
		Address: senderEmail,
	}})

	toAddrs := parseRecipientAddresses(record.GetString("recipients_to"))
	if len(toAddrs) > 0 {
		h.SetAddressList("To", toAddrs)
	}

	ccAddrs := parseRecipientAddresses(record.GetString("recipients_cc"))
	if len(ccAddrs) > 0 {
		h.SetAddressList("Cc", ccAddrs)
	}

	attachmentFiles := record.GetStringSlice("attachments")
	htmlBody := loadHTMLBody(app, record)
	textBody := record.GetString("snippet")

	switch {
	case len(attachmentFiles) > 0:
		h.SetContentType("multipart/mixed", map[string]string{"boundary": partBoundary(record, "mixed")})
		mw, err := message.CreateWriter(&buf, h.Header)
		if err != nil {
			return nil, fmt.Errorf("failed to create mail writer: %w", err)
		}
		var altH message.Header
		altH.SetContentType("multipart/alternative", map[string]string{"boundary": partBoundary(record, "alternative")})
		altW, err := mw.CreatePart(altH)
		if err != nil {
			return nil, fmt.Errorf("failed to create alternative part: %w", err)
		}
		if err := writeTextParts(altW, textBody, htmlBody); err != nil {
			return nil, err
		}
		for _, filename := range attachmentFiles {
			if err := writeAttachmentFromRecord(app, record, filename, mw); err != nil {
				app.Logger().Warn("failed to write attachment to RFC5322", "filename", filename, "error", err)
			}
		}
		if err := mw.Close(); err != nil {
			return nil, err
		}
	case htmlBody != "":
		h.SetContentType("multipart/alternative", map[string]string{"boundary": partBoundary(record, "alternative")})
		altW, err := message.CreateWriter(&buf, h.Header)
		if err != nil {
			return nil, fmt.Errorf("failed to create mail writer: %w", err)
		}
		if err := writeTextParts(altW, textBody, htmlBody); err != nil {
			return nil, err
		}
	default:
		h.SetContentType("text/plain", map[string]string{"charset": "utf-8"})
		h.Set("Content-Transfer-Encoding", "quoted-printable")
		w, err := message.CreateWriter(&buf, h.Header)
		if err != nil {
			return nil, fmt.Errorf("failed to create writer: %w", err)
		}
		if _, err := io.WriteString(w, textBody); err != nil {
			return nil, err
		}
		if err := w.Close(); err != nil {
			return nil, err
		}
	}

	return buf.Bytes(), nil
}

// partBoundary is the boundary of one multipart level of a record's message.
// It is fixed per record, not random: a mail app fetches a message in pieces
// (the header, then the text in chunks), each in its own FETCH, and every
// FETCH builds the message again. Random boundaries make the pieces disagree,
// and the app then reads the whole message, attachments included, as text.
func partBoundary(record *core.Record, level string) string {
	sum := sha256.Sum256([]byte(record.Id + "/" + level))
	return hex.EncodeToString(sum[:])
}

// writeTextParts writes the text and HTML bodies into a multipart/alternative
// writer and closes it.
func writeTextParts(altW *message.Writer, textBody, htmlBody string) error {
	if err := writeTextPart(altW, "text/plain", textBody); err != nil {
		return err
	}
	if htmlBody != "" {
		if err := writeTextPart(altW, "text/html", htmlBody); err != nil {
			return err
		}
	}
	return altW.Close()
}

func writeTextPart(altW *message.Writer, mediaType, body string) error {
	var h message.Header
	h.SetContentType(mediaType, map[string]string{"charset": "utf-8"})
	h.Set("Content-Transfer-Encoding", "quoted-printable")
	h.SetContentDisposition("inline", nil)
	w, err := altW.CreatePart(h)
	if err != nil {
		return fmt.Errorf("failed to create %s part: %w", mediaType, err)
	}
	if _, err := io.WriteString(w, body); err != nil {
		return err
	}
	return w.Close()
}

func writeAttachmentFromRecord(app core.App, record *core.Record, filename string, mw *message.Writer) error {
	fsys, err := app.NewFilesystem()
	if err != nil {
		return err
	}
	defer fsys.Close()

	key := record.BaseFilesPath() + "/" + filename
	blob, err := fsys.GetReader(key)
	if err != nil {
		return fmt.Errorf("failed to read attachment file: %w", err)
	}
	defer blob.Close()

	data, err := io.ReadAll(blob)
	if err != nil {
		return err
	}

	name := attachmentName(record, filename)
	contentType := mime.TypeByExtension(filepath.Ext(name))
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	var attH message.Header
	attH.SetContentType(contentType, map[string]string{"name": name})
	attH.SetContentDisposition("attachment", map[string]string{"filename": name})
	attH.Set("Content-Transfer-Encoding", "base64")

	aw, err := mw.CreatePart(attH)
	if err != nil {
		return err
	}
	// The writer encodes the part by its Content-Transfer-Encoding header, so
	// it takes the raw bytes; encoding them here as well sends base64 of base64.
	if _, err := aw.Write(data); err != nil {
		return err
	}
	return aw.Close()
}

// parseRFC5322 turns a raw message into the storedMessage that IMAP APPEND,
// SMTP submission and SMTP inbound store or send. It accepts any input and
// never fails: readTree salvages a part tree, RFC 8621's parseStructure picks
// the bodies and files, and flatten maps them onto storedMessage. The report
// says what had to be salvaged.
func parseRFC5322(raw []byte) (*storedMessage, parseReport) {
	root, warnings := readTree(raw)
	msg := storedHeaderFields(gomail.Header{Header: message.Header{Header: root.Header}})
	lists := parseStructure(root)
	flatten(lists, msg)
	return msg, parseReport{Warnings: warnings, root: root, lists: lists, msg: msg}
}

// storedHeaderFields reads the fields storedMessage keeps from the top-level
// header.
func storedHeaderFields(h gomail.Header) *storedMessage {
	date, _ := h.Date()
	subject, _ := h.Subject()
	messageID, _ := h.MessageID()

	// go-message returns message ids without their angle brackets; these
	// values are stored, matched against stored ids, and relayed as headers
	// by SMTP submission, all of which need the "<id@host>" form.
	msg := &storedMessage{
		MessageID: normalizeMessageID(messageID),
		Subject:   subject,
		Date:      date.UTC().Format(time.RFC3339),
		Headers:   rfc5322Headers(h),
	}

	if inReplyTo, err := h.MsgIDList("In-Reply-To"); err == nil && len(inReplyTo) > 0 {
		msg.InReplyTo = normalizeMessageID(inReplyTo[0])
	}

	if refs, err := h.MsgIDList("References"); err == nil && len(refs) > 0 {
		for i, ref := range refs {
			refs[i] = normalizeMessageID(ref)
		}
		msg.References = strings.Join(refs, " ")
	}

	if from, err := h.AddressList("From"); err == nil && len(from) > 0 {
		msg.SenderName = from[0].Name
		msg.SenderEmail = from[0].Address
	}

	if to, err := h.AddressList("To"); err == nil {
		for _, addr := range to {
			msg.To = append(msg.To, Recipient{Name: addr.Name, Email: addr.Address})
		}
	}

	if cc, err := h.AddressList("Cc"); err == nil {
		for _, addr := range cc {
			msg.Cc = append(msg.Cc, Recipient{Name: addr.Name, Email: addr.Address})
		}
	}
	return msg
}

// newInboundAttachment names an unnamed part from its content type, so the
// stored file keeps an extension the client can open it with.
func newInboundAttachment(filename, contentType, contentID string, body []byte) InboundAttachment {
	if filename == "" {
		filename = "attachment"
		if exts, _ := mime.ExtensionsByType(contentType); len(exts) > 0 {
			filename += exts[0]
		}
	}
	return InboundAttachment{
		Name:        filename,
		ContentType: contentType,
		Content:     base64.StdEncoding.EncodeToString(body),
		ContentID:   contentID,
		Size:        int64(len(body)),
	}
}

// loadHTMLBody reads the body_html file content from a message record.
func loadHTMLBody(app core.App, record *core.Record) string {
	htmlFile := record.GetString("body_html")
	if htmlFile == "" {
		return ""
	}

	fsys, err := app.NewFilesystem()
	if err != nil {
		return ""
	}
	defer fsys.Close()

	key := record.BaseFilesPath() + "/" + htmlFile
	blob, err := fsys.GetReader(key)
	if err != nil {
		return ""
	}
	defer blob.Close()

	data, err := io.ReadAll(blob)
	if err != nil {
		return ""
	}
	return string(data)
}

// messageDate is the date IMAP reports for a message: its Date header and
// INTERNALDATE. PocketBase stores dates as "2006-01-02 15:04:05.000Z", which
// time.RFC3339 does not read, so the field is read as a PocketBase date. A row
// with no date uses the time it was stored, never the current time: every
// FETCH builds the message again, and a moving date changes its bytes.
func messageDate(record *core.Record) time.Time {
	if d := record.GetDateTime("date"); !d.IsZero() {
		return d.Time()
	}
	return record.GetDateTime("created").Time()
}

func parseRecipientAddresses(jsonStr string) []*gomail.Address {
	if jsonStr == "" || jsonStr == "[]" || jsonStr == "null" {
		return nil
	}

	var recipients []Recipient
	if err := json.Unmarshal([]byte(jsonStr), &recipients); err != nil {
		return nil
	}

	addrs := make([]*gomail.Address, 0, len(recipients))
	for _, r := range recipients {
		addrs = append(addrs, &gomail.Address{Name: r.Name, Address: r.Email})
	}
	return addrs
}

func fileExtension(filename string) string {
	dot := strings.LastIndex(filename, ".")
	if dot < 0 {
		return ""
	}
	return filename[dot+1:]
}
