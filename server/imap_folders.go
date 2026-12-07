package mail

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/search"
	"github.com/emersion/go-imap/v2"
	"github.com/pocketbase/dbx"
	"tinycld.org/core/logging"
)

var imapLog = logging.ForPackage("mail")

const imapDelim = '/'

// defaultLabelColor is assigned to labels created via IMAP since the protocol
// provides no way for clients to specify a color. Users can recolor from the web UI.
const defaultLabelColor = "#64748b"

// systemFolder describes a built-in IMAP folder mapped to mail_thread_state fields.
type systemFolder struct {
	Name       string
	Attr       imap.MailboxAttr // RFC 6154 SPECIAL-USE attribute
	Selectable bool
}

var systemFolders = []systemFolder{
	{Name: "INBOX", Attr: "", Selectable: true},
	{Name: "Sent", Attr: imap.MailboxAttrSent, Selectable: true},
	{Name: "Drafts", Attr: imap.MailboxAttrDrafts, Selectable: true},
	{Name: "Trash", Attr: imap.MailboxAttrTrash, Selectable: true},
	{Name: "Spam", Attr: imap.MailboxAttrJunk, Selectable: true},
	{Name: "Archive", Attr: imap.MailboxAttrArchive, Selectable: true},
	{Name: "Starred", Attr: imap.MailboxAttrFlagged, Selectable: true},
	{Name: "All Mail", Attr: imap.MailboxAttrAll, Selectable: true},
	{Name: labelFolderParent, Attr: imap.MailboxAttrNoSelect, Selectable: false},
	// Listed only while the user has address views (see listUserFolders).
	{Name: addressFolderParent, Attr: imap.MailboxAttrNoSelect, Selectable: false},
}

const addressFolderParent = "Addresses"

// imapNameToFolder maps an IMAP folder name to the PocketBase filter field values.
// Returns: folderValue (for mail_thread_state.folder), isVirtual, filterExpr
func imapNameToFolder(name string) (folder string, isVirtual bool) {
	switch strings.ToLower(name) {
	case "inbox":
		return "inbox", false
	case "sent":
		return "sent", false
	case "drafts":
		return "drafts", false
	case "trash":
		return "trash", false
	case "spam":
		return "spam", false
	case "archive":
		return "archive", false
	case "starred":
		return "starred", true
	case "all mail":
		return "all", true
	default:
		return "", false
	}
}

// folderToFilter builds a PocketBase filter expression for querying
// mail_thread_state records visible in a given IMAP folder of ONE mailbox.
// For label folders, it resolves the label name to a set of thread_state IDs
// via label_assignments (the polymorphic junction the web UI also uses) and
// emits an `id ~ ...` filter. Returns an impossible filter if the label
// doesn't exist or the folder name is unknown.
//
// Every branch pins `thread.mailbox`: thread-state rows are per-user, so a
// user+folder filter alone unions every mailbox the user belongs to — support
// threads showing inside Personal/INBOX, with unseen counts inflated to match.
// The mailbox is the session's SELECTed (or STATUSed) namespace, resolved
// from the folder path prefix.
func folderToFilter(app core.App, imapName string, user *core.Record, mailboxID string) (string, map[string]any) {
	filter, params := folderToUserFilter(app, imapName, user)
	if params == nil {
		return filter, params
	}
	params["mailbox"] = mailboxID
	return "thread.mailbox = {:mailbox} && (" + filter + ")", params
}

func folderToUserFilter(app core.App, imapName string, user *core.Record) (string, map[string]any) {
	userID := user.Id
	folder, isVirtual := imapNameToFolder(imapName)

	if isVirtual {
		switch folder {
		case "starred":
			return "user = {:user} && is_starred = true",
				map[string]any{"user": userID}
		case "all":
			return "user = {:user}",
				map[string]any{"user": userID}
		}
	}

	// Sent is a flag, not a folder: a reply leaves its thread where it was
	// (usually the Inbox) and marks it sent. Trash and spam leave Sent, as in
	// the web view.
	if folder == "sent" {
		return "user = {:user} && is_sent = true && folder != 'trash' && folder != 'spam'",
			map[string]any{"user": userID}
	}

	// Label folder: Labels/<name> — filter via label_assignments
	if labelName := extractLabelName(imapName); labelName != "" {
		return labelFolderFilter(app, labelName, user)
	}

	if email, ok := extractAddressView(imapName); ok {
		return addressFolderFilter(app, email, userID)
	}

	// Standard folder
	if folder != "" {
		return "user = {:user} && folder = {:folder}",
			map[string]any{"user": userID, "folder": folder}
	}

	// Unknown folder — return impossible filter
	return "id = ''", nil
}

// labelFolderFilter resolves a label name to a mail_thread_state filter that
// keeps the rows the user assigned that label to. The label must be one the
// labels list rule shows the user (see findFolderLabel). Returns an
// impossible filter if there is no such label.
//
// The join is one @collection alias, so its size does not grow with the
// label: a filter with one clause per assigned thread passed PocketBase's
// 200-expression limit and failed every folder with more threads than that.
// All four conditions share the alias `la`, so they test the same assignment
// row.
func labelFolderFilter(app core.App, labelName string, user *core.Record) (string, map[string]any) {
	label, err := findFolderLabel(app, labelName, user)
	if err != nil || label == nil {
		return "id = ''", nil
	}
	userID := user.Id

	return `user = {:user}` +
			` && @collection.label_assignments:la.record_id ?= id` +
			` && @collection.label_assignments:la.label ?= {:label}` +
			` && @collection.label_assignments:la.collection ?= "mail_thread_state"` +
			` && @collection.label_assignments:la.user ?= {:user}`,
		map[string]any{"user": userID, "label": label.Id}
}

// maxListedLabels caps the Labels/<name> folders one LIST returns.
const maxListedLabels = 100

// visibleLabels returns the labels matching filter (empty for all) that the
// labels collection's list rule shows the user, as the REST list would.
// IMAP bypasses the REST layer, so the rule is applied here instead of
// restated: a hand-written copy (shared or own) once let a guest see shared
// labels that the rule hides from guests.
func visibleLabels(app core.App, user *core.Record, filter string, params dbx.Params, limit int) ([]*core.Record, error) {
	col, err := app.FindCollectionByNameOrId("labels")
	if err != nil {
		return nil, fmt.Errorf("labels collection: %w", err)
	}
	if col.ListRule == nil {
		// Superusers only: nobody signs in to IMAP as one.
		return nil, nil
	}
	resolver := core.NewRecordFieldResolver(app, col, &core.RequestInfo{
		Auth:    user,
		Method:  http.MethodGet,
		Context: core.RequestInfoContextDefault,
	}, true)
	q := app.RecordQuery(col)
	if *col.ListRule != "" {
		expr, err := search.FilterData(*col.ListRule).BuildExpr(resolver)
		if err != nil {
			return nil, fmt.Errorf("labels list rule: %w", err)
		}
		q.AndWhere(expr)
	}
	if filter != "" {
		expr, err := search.FilterData(filter).BuildExpr(resolver, params)
		if err != nil {
			return nil, fmt.Errorf("labels filter: %w", err)
		}
		q.AndWhere(expr)
	}
	if err := resolver.UpdateQuery(q); err != nil {
		return nil, fmt.Errorf("labels list rule joins: %w", err)
	}
	q.OrderBy("{{labels}}.[[name]] ASC")
	if limit > 0 {
		q.Limit(int64(limit))
	}
	var labels []*core.Record
	if err := q.All(&labels); err != nil {
		return nil, fmt.Errorf("label lookup: %w", err)
	}
	return labels, nil
}

// findFolderLabel returns the label a "Labels/<name>" folder shows: one the
// labels list rule shows the user (a shared label or their own). It returns
// nil when there is no such label.
func findFolderLabel(app core.App, labelName string, user *core.Record) (*core.Record, error) {
	labels, err := visibleLabels(app, user, `name = {:name}`, dbx.Params{"name": labelName}, 1)
	if err != nil {
		return nil, err
	}
	if len(labels) == 0 {
		return nil, nil
	}
	return labels[0], nil
}

const labelFolderParent = "Labels"

// cutFolderPrefix returns the rest of name after "<parent>/". The parent
// matches without regard to case, as the system folder names do.
func cutFolderPrefix(name, parent string) (rest string, ok bool) {
	prefix := parent + "/"
	if len(name) <= len(prefix) || !strings.EqualFold(name[:len(prefix)], prefix) {
		return "", false
	}
	return name[len(prefix):], true
}

// extractLabelName returns the label name from a "Labels/<name>" folder path,
// or empty string if the name doesn't match the pattern.
func extractLabelName(imapName string) string {
	name, _ := cutFolderPrefix(imapName, labelFolderParent)
	return name
}

// isLabelFolder returns true if the IMAP folder name represents a label.
func isLabelFolder(name string) bool {
	return extractLabelName(name) != ""
}

// addressView is one address of the personal inbox shown as its own folder.
type addressView struct {
	ID    string
	Email string
}

// addressViewsFor returns the address views of the user's personal inbox.
func addressViewsFor(app core.App, userID string) ([]addressView, error) {
	_, views, err := personalAddressViews(app, userID)
	return views, err
}

// personalAddressViews returns the user's personal inbox and its visible
// addresses, ordered by domain rank, then local part. A view of one address
// is the whole inbox, so with the switch off or fewer than two visible
// addresses there are no views.
func personalAddressViews(app core.App, userID string) (inboxID string, views []addressView, err error) {
	identity, err := app.FindFirstRecordByFilter("mail_identities",
		"user = {:user} && retired != true && inbox != ''", dbx.Params{"user": userID})
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, nil
	}
	if err != nil {
		return "", nil, fmt.Errorf("identity lookup: %w", err)
	}
	inboxID = identity.GetString("inbox")
	if !identity.GetBool("address_views") {
		return inboxID, nil, nil
	}
	hidden := identity.GetStringSlice("hidden_address_views")

	addresses, err := app.FindRecordsByFilter("mail_addresses", "mailbox = {:inbox}", "", 0, 0,
		dbx.Params{"inbox": inboxID})
	if err != nil {
		return "", nil, fmt.Errorf("list inbox addresses: %w", err)
	}
	domainIDs := make([]string, 0, len(addresses))
	for _, address := range addresses {
		domainIDs = append(domainIDs, address.GetString("domain"))
	}
	domains, err := app.FindRecordsByIds("mail_domains", domainIDs)
	if err != nil {
		return "", nil, fmt.Errorf("load address domains: %w", err)
	}
	domainByID := make(map[string]*core.Record, len(domains))
	for _, domain := range domains {
		domainByID[domain.Id] = domain
	}

	type ranked struct {
		view  addressView
		rank  int
		local string
	}
	var visible []ranked
	for _, address := range addresses {
		domain := domainByID[address.GetString("domain")]
		if domain == nil || slices.Contains(hidden, address.Id) {
			continue
		}
		local := address.GetString("local_part")
		visible = append(visible, ranked{
			view:  addressView{ID: address.Id, Email: local + "@" + domain.GetString("domain")},
			rank:  domain.GetInt("rank"),
			local: local,
		})
	}
	if len(visible) < 2 {
		return inboxID, nil, nil
	}
	sort.Slice(visible, func(i, j int) bool {
		a, b := visible[i], visible[j]
		if a.rank != b.rank {
			return a.rank < b.rank
		}
		if a.local != b.local {
			return a.local < b.local
		}
		return a.view.Email < b.view.Email
	})
	views = make([]addressView, len(visible))
	for i, r := range visible {
		views[i] = r.view
	}
	return inboxID, views, nil
}

// addressFolderFilter keeps the user's inbox rows whose thread used the
// address. The email resolves only among the user's current views, so a
// client that still has a view selected after the switch went off, or after
// the address was hidden, sees an empty folder instead of an error.
//
// `~` is a substring test on the space-separated id list. Ids are 15
// characters of [a-z0-9], so a match is the whole id.
func addressFolderFilter(app core.App, email, userID string) (string, map[string]any) {
	views, err := addressViewsFor(app, userID)
	if err != nil {
		imapLog.Warn("could not read the address views", "user", userID, "error", err)
		return "id = ''", nil
	}
	for _, view := range views {
		if strings.EqualFold(view.Email, email) {
			return "user = {:user} && folder = 'inbox' && address_keys ~ {:address}",
				map[string]any{"user": userID, "address": view.ID}
		}
	}
	return "id = ''", nil
}

// extractAddressView returns the email of an "Addresses/<email>" folder path.
func extractAddressView(name string) (email string, ok bool) {
	return cutFolderPrefix(name, addressFolderParent)
}

// isAddressFolder returns true if the IMAP folder name is an address view.
func isAddressFolder(name string) bool {
	_, ok := extractAddressView(name)
	return ok
}

// isReadOnlyFolder reports a folder that messages cannot be copied, moved or
// appended into: a \Noselect parent, All Mail, which lists every thread and
// so has no folder value to file one under, or an address view, whose
// content follows the addresses a thread used.
func isReadOnlyFolder(name string) bool {
	if isAddressFolder(name) {
		return true
	}
	if folder, isVirtual := imapNameToFolder(name); isVirtual && folder == "all" {
		return true
	}
	for _, sf := range systemFolders {
		if !sf.Selectable && strings.EqualFold(sf.Name, name) {
			return true
		}
	}
	return false
}

// listUserFolders returns all IMAP folders available to a user, including
// system folders and label-based folders.
// Label folders are the labels the labels list rule shows the user (shared
// labels and their own; none for a guest). views are the address views to
// list; the caller passes them only for the personal inbox.
func listUserFolders(app core.App, user *core.Record, views []addressView) ([]imap.ListData, error) {
	var result []imap.ListData

	// System folders
	for _, sf := range systemFolders {
		if sf.Name == addressFolderParent && len(views) == 0 {
			continue
		}
		data := imap.ListData{
			Mailbox: sf.Name,
			Delim:   imapDelim,
		}
		if sf.Attr != "" {
			data.Attrs = append(data.Attrs, sf.Attr)
		}
		if !sf.Selectable && sf.Attr != imap.MailboxAttrNoSelect {
			data.Attrs = append(data.Attrs, imap.MailboxAttrNoSelect)
		}
		result = append(result, data)
	}

	// Visible labels → Labels/<name>. A failed lookup lists no label folders
	// rather than failing LIST.
	labels, err := visibleLabels(app, user, "", nil, maxListedLabels)
	if err != nil {
		imapLog.Warn("imap list: label lookup failed", "user", logUserID(user), "err", err)
	}
	for _, label := range labels {
		result = append(result, imap.ListData{
			Mailbox: labelFolderParent + "/" + label.GetString("name"),
			Delim:   imapDelim,
		})
	}

	for _, view := range views {
		result = append(result, imap.ListData{
			Mailbox: addressFolderParent + "/" + view.Email,
			Delim:   imapDelim,
		})
	}

	return result, nil
}

// errLabelDenied is the refusal of a label write that the labels
// collection's own rule does not admit.
var errLabelDenied = &imap.Error{
	Type: imap.StatusResponseTypeNo,
	Code: imap.ResponseCodeNoPerm,
	Text: "You may not change this label",
}

// labelRuleAdmits asks the labels collection rule the same question the REST
// API asks for a web-app write. IMAP bypasses the REST layer, so no rule runs
// for us; a hand-copied Go check would be a second definition of who may
// manage labels, free to drift from the collection rule. body is the request
// body the same write would send over REST (nil for a delete), so a rule that
// reads @request.body sees what it would see there.
func labelRuleAdmits(app core.App, user, record *core.Record, method string, body map[string]any, rule *string) error {
	ok, err := app.CanAccessRecord(record, &core.RequestInfo{
		Auth:    user,
		Method:  method,
		Body:    body,
		Context: core.RequestInfoContextDefault,
	}, rule)
	if err != nil {
		// An unevaluable rule must not fail open.
		imapLog.Warn("label rule evaluation failed", "label", record.Id, "err", err)
		return errLabelDenied
	}
	if !ok {
		return errLabelDenied
	}
	return nil
}

// saveLabelChecked saves a label only if rule (the CreateRule or the
// UpdateRule) admits the user. The save runs in a transaction that rolls back
// on refusal, because CanAccessRecord evaluates the rule as a query filtered
// to the record's id: an unsaved record matches nothing.
func saveLabelChecked(app core.App, user, record *core.Record, method string, body map[string]any, rule *string) error {
	return app.RunInTransaction(func(txApp core.App) error {
		if err := txApp.Save(record); err != nil {
			return err
		}
		return labelRuleAdmits(txApp, user, record, method, body, rule)
	})
}

// errLabelNotFound answers DELETE and RENAME of a label folder that does not
// exist, or that the labels list rule hides from the caller: the two must
// look the same, or the refusal would reveal a label the caller cannot see.
var errLabelNotFound = &imap.Error{
	Type: imap.StatusResponseTypeNo,
	Code: imap.ResponseCodeNonExistent,
	Text: "Label not found",
}

// errLabelExists answers CREATE or RENAME onto the name of a shared label the
// caller can see.
var errLabelExists = &imap.Error{
	Type: imap.StatusResponseTypeNo,
	Code: imap.ResponseCodeAlreadyExists,
	Text: "Label already exists",
}

// findSharedLabel returns the shared label (user = "") with the given name
// that the labels list rule shows the user, or nil when there is none.
func findSharedLabel(app core.App, user *core.Record, labelName string) (*core.Record, error) {
	labels, err := visibleLabels(app, user, `name = {:name} && user = ""`, dbx.Params{"name": labelName}, 1)
	if err != nil || len(labels) == 0 {
		return nil, err
	}
	return labels[0], nil
}

// createLabelFolder creates a new shared label for a "Labels/<name>" folder.
// IMAP-created labels are always shared (user = ""); personal labels
// stay a web-UI concept. The labels CreateRule decides who may create one.
//
// "Already exists" is answered only for a label the caller can see. For an
// existing label the list rule hides, the create rule answers, as it does for
// a new name: it admits only owners and admins, who see every shared label,
// so its NOPERM to anybody else says nothing about which names exist. The
// labels collection has no unique index on name, so the save inside the rule
// check cannot fail differently for a taken name.
func createLabelFolder(app core.App, user *core.Record, imapName string) error {
	labelName := extractLabelName(imapName)
	if labelName == "" {
		return fmt.Errorf("invalid label folder name: %s", imapName)
	}

	existing, err := findSharedLabel(app, user, labelName)
	if err != nil {
		return err
	}
	if existing != nil {
		return errLabelExists
	}

	collection, err := app.FindCollectionByNameOrId("labels")
	if err != nil {
		return fmt.Errorf("labels collection not found: %w", err)
	}
	record := core.NewRecord(collection)
	record.Set("name", labelName)
	record.Set("color", defaultLabelColor)
	body := map[string]any{"name": labelName, "color": defaultLabelColor, "user": ""}
	return saveLabelChecked(app, user, record, http.MethodPost, body, collection.CreateRule)
}

// deleteLabelFolder deletes a shared label if the labels DeleteRule admits
// the user. IMAP can only delete shared labels; personal labels are managed
// from the web UI.
func deleteLabelFolder(app core.App, user *core.Record, imapName string) error {
	labelName := extractLabelName(imapName)
	if labelName == "" {
		return fmt.Errorf("invalid label folder name: %s", imapName)
	}

	label, err := findSharedLabel(app, user, labelName)
	if err != nil {
		return err
	}
	if label == nil {
		return errLabelNotFound
	}
	if err := labelRuleAdmits(app, user, label, http.MethodDelete, nil, label.Collection().DeleteRule); err != nil {
		return err
	}
	return app.Delete(label)
}

// renameLabelFolder renames a shared label if the labels UpdateRule admits
// the user. IMAP can only rename shared labels; personal labels are managed
// from the web UI.
func renameLabelFolder(app core.App, user *core.Record, oldName, newName string) error {
	oldLabel := extractLabelName(oldName)
	newLabel := extractLabelName(newName)
	if oldLabel == "" || newLabel == "" {
		return fmt.Errorf("can only rename label folders")
	}

	label, err := findSharedLabel(app, user, oldLabel)
	if err != nil {
		return err
	}
	if label == nil {
		return errLabelNotFound
	}
	// Two shared labels with one name would make one Labels/<name> folder
	// stand for both; refuse as CREATE of that name does.
	taken, err := findSharedLabel(app, user, newLabel)
	if err != nil {
		return err
	}
	if taken != nil && taken.Id != label.Id {
		return errLabelExists
	}
	label.Set("name", newLabel)
	body := map[string]any{"name": newLabel}
	return saveLabelChecked(app, user, label, http.MethodPatch, body, label.Collection().UpdateRule)
}

// isServerFolder reports a folder a client cannot create, delete or rename:
// a system folder or an address view.
func isServerFolder(name string) bool {
	return isSystemFolder(name) || isAddressFolder(name)
}

// isSystemFolder returns true if the folder name is a built-in system folder
// that cannot be created, deleted, or renamed.
func isSystemFolder(name string) bool {
	for _, sf := range systemFolders {
		if strings.EqualFold(sf.Name, name) {
			return true
		}
	}
	return false
}
