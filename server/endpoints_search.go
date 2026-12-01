package mail

import (
	"context"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"github.com/pocketbase/dbx"
	"tinycld.org/core/logging"
	"tinycld.org/packages/mail/api"
)

var searchLog = logging.ForPackage("mail")

// searchResultRow is the SQL scan target for the search queries. It is wider
// than the HTTP wire type: the federated search palette (search_source.go)
// reads the display columns (subject, participants, mailbox, attachments)
// straight off the row, while the thin HTTP wire type (api.SearchResultItem)
// carries only ids, the FTS highlights, and the date/count the CLI prints —
// the web client resolves the rest of its display from its own live rows.
// db tags serve the scan, json tags the wire; TestMapResults_CoversEveryAPIField
// asserts the wire field set is a subset of the row's.
type searchResultRow struct {
	ThreadID         string `db:"thread_id"`
	StateID          string `db:"state_id"`
	Subject          string `db:"subject"`
	SubjectHighlight string `db:"subject_highlight"`
	SnippetHighlight string `db:"snippet_highlight"`
	LatestDate       string `db:"latest_date"`
	Participants     string `db:"participants"`
	MessageCount     int    `db:"message_count"`
	MailboxID        string `db:"mailbox_id"`
	HasAttachments   bool   `db:"has_attachments"`
}

// mapResults narrows the SQL rows to the thin HTTP wire shape. The federated
// search palette needs the fuller row (see searchMailResultRows) — this is
// only for handleSearch's JSON response.
func mapResults(rows []searchResultRow) []api.SearchResultItem {
	items := make([]api.SearchResultItem, len(rows))
	for i, r := range rows {
		items[i] = api.SearchResultItem{
			ThreadID:         r.ThreadID,
			StateID:          r.StateID,
			SubjectHighlight: r.SubjectHighlight,
			SnippetHighlight: r.SnippetHighlight,
			LatestDate:       r.LatestDate,
			MessageCount:     r.MessageCount,
		}
	}
	return items
}

// threadHasAttachmentsExpr returns a SQL expression that evaluates to 1 if any
// message in thread `t` has attachments, else 0. Aggregated per-thread so the
// indicator is correct regardless of which message matched the FTS query.
const threadHasAttachmentsExpr = `EXISTS (SELECT 1 FROM mail_messages WHERE thread = t.id AND has_attachments = 1)`

func hasStructuredFilters(f *api.SearchRequest) bool {
	return f.From != "" || f.To != "" || f.Subject != "" ||
		f.DateAfter != "" || f.DateBefore != "" ||
		f.HasAttachment || f.Folder != ""
}

func hasAnyFilter(f *api.SearchRequest) bool {
	return hasStructuredFilters(f) || f.HasWords != ""
}

// parseSearchRequest reads the api.SearchRequest contract off the query
// string. Parameters outside the contract are deliberately ignored (removed
// ones like not_words / size_* have no field to land in). Limit is clamped to
// (0, 100] with a default of 25; Offset to >= 0.
func parseSearchRequest(r *http.Request) api.SearchRequest {
	query := r.URL.Query()
	req := api.SearchRequest{
		Query:         query.Get("q"),
		MailboxID:     query.Get("mailbox_id"),
		Limit:         25,
		From:          strings.TrimSpace(query.Get("from")),
		To:            strings.TrimSpace(query.Get("to")),
		Subject:       strings.TrimSpace(query.Get("subject")),
		HasWords:      strings.TrimSpace(query.Get("has_words")),
		Exclude:       strings.TrimSpace(query.Get("not")),
		DateAfter:     strings.TrimSpace(query.Get("date_after")),
		DateBefore:    strings.TrimSpace(query.Get("date_before")),
		Folder:        strings.TrimSpace(query.Get("folder")),
		HasAttachment: query.Get("has_attachment") == "true",
	}
	if l, err := strconv.Atoi(query.Get("limit")); err == nil && l > 0 && l <= 100 {
		req.Limit = l
	}
	if o, err := strconv.Atoi(query.Get("offset")); err == nil && o >= 0 {
		req.Offset = o
	}
	return req
}

// buildMessageWhere builds additional WHERE clauses and params for mail_messages filters.
func buildMessageWhere(f *api.SearchRequest, params map[string]any) string {
	var clauses []string

	if f.From != "" {
		params["fromLike"] = "%" + f.From + "%"
		clauses = append(clauses, "(m.sender_name LIKE {:fromLike} OR m.sender_email LIKE {:fromLike})")
	}
	if f.To != "" {
		params["toLike"] = "%" + f.To + "%"
		clauses = append(clauses, "(m.recipients_to LIKE {:toLike} OR m.recipients_cc LIKE {:toLike})")
	}
	if f.Subject != "" {
		params["subjectLike"] = "%" + f.Subject + "%"
		clauses = append(clauses, "m.subject LIKE {:subjectLike}")
	}
	if f.DateAfter != "" {
		params["dateAfter"] = f.DateAfter
		clauses = append(clauses, "m.date >= {:dateAfter}")
	}
	if f.DateBefore != "" {
		params["dateBefore"] = f.DateBefore
		clauses = append(clauses, "m.date <= {:dateBefore}")
	}
	if f.HasAttachment {
		clauses = append(clauses, "m.has_attachments = 1")
	}

	if len(clauses) == 0 {
		return ""
	}
	return " AND " + strings.Join(clauses, " AND ")
}

// buildStateJoin joins the caller's own mail_thread_state row to every hit,
// so each result carries its state id, and narrows by folder when asked.
// Single-org: state is keyed by the user directly.
func buildStateJoin(f *api.SearchRequest, userID string, params map[string]any) string {
	params["stateUser"] = userID
	join := " JOIN mail_thread_state ts ON ts.thread = t.id AND ts.user = {:stateUser}"
	switch f.Folder {
	case "":
		return join
	case "starred":
		return join + " AND ts.is_starred = 1"
	case "sent":
		// Sent is a flag, not a folder (see markThreadSent).
		return join + " AND ts.is_sent = 1 AND ts.folder NOT IN ('trash', 'spam')"
	default:
		params["folder"] = f.Folder
		return join + " AND ts.folder = {:folder}"
	}
}

// handleSearch serves GET /api/mail/search — the in-app advanced search, whose
// structured filters (from, to, subject, has_words, dates, has_attachment,
// folder) the federated palette does not offer.
func handleSearch(app core.App, re *core.RequestEvent) error {
	resp, err := SearchMail(re.Request.Context(), app, re.Auth.Id, parseSearchRequest(re.Request))
	if err != nil {
		return err
	}
	return re.JSON(http.StatusOK, resp)
}

// SearchMail runs a mail search for one user and returns the thin HTTP wire
// shape. It narrows searchMailResultRows to api.SearchResponse; parsing and
// JSON encoding stay in handleSearch, so the route's behavior — and
// endpoints_search_contract_test.go — are untouched.
//
// The federated search palette (search_source.go) does not call this: it
// calls searchMailResultRows directly, because it needs the display columns
// the wire type no longer carries.
func SearchMail(ctx context.Context, app core.App, userID string, filters api.SearchRequest) (api.SearchResponse, error) {
	rows, total, err := searchMailResultRows(ctx, app, userID, filters)
	if err != nil {
		return api.SearchResponse{Items: []api.SearchResultItem{}, Total: 0}, err
	}
	return api.SearchResponse{Items: mapResults(rows), Total: total}, nil
}

// searchMailResultRows runs the mail search and returns the full SQL rows
// (display columns included) plus the total match count. Both handleSearch
// (via SearchMail) and the federated search palette (search_source.go) read
// from this one query so there is one implementation of mail search, not two.
//
// The queries are bound to ctx. When it ends — the request was dropped, or the
// federated search's time is up — the search returns ctx's error, not a 500.
func searchMailResultRows(ctx context.Context, app core.App, userID string, filters api.SearchRequest) ([]searchResultRow, int, error) {
	if err := ctx.Err(); err != nil {
		return nil, 0, err
	}
	q := filters.Query
	mailboxID := filters.MailboxID
	limit := filters.Limit
	offset := filters.Offset

	// FTS terms come from the main query OR the Body (hasWords) field. Without
	// counting hasWords here, a body-only search (empty main box, Body filled)
	// would skip the FTS path and fall through to a structured query that
	// ignores hasWords — returning every thread instead of the body matches.
	hasFTSTerms := len(q) >= 2 || filters.HasWords != ""
	hasFilters := hasAnyFilter(&filters)

	if !hasFTSTerms && !hasFilters {
		return nil, 0, nil
	}

	// A lookup FAILURE must not read as an empty result set — that swallow is
	// what let the ts.user_org rename present as a silent zero. No accessible
	// mailboxes, by contrast, is a genuinely empty answer.
	accessibleMailboxIDs, err := getUserMailboxIDs(app, userID, mailboxID)
	if err != nil {
		searchLog.ErrorContext(ctx, "search mailbox lookup failed", "error", err, "user", userID)
		return nil, 0, router.NewApiError(http.StatusInternalServerError, "Search failed", nil)
	}
	if len(accessibleMailboxIDs) == 0 {
		return nil, 0, nil
	}

	mailboxParams := make(map[string]any)
	mailboxPlaceholders := make([]string, len(accessibleMailboxIDs))
	for i, id := range accessibleMailboxIDs {
		key := "mb" + strconv.Itoa(i)
		mailboxParams[key] = id
		mailboxPlaceholders[i] = "{:" + key + "}"
	}
	inClause := "(" + strings.Join(mailboxPlaceholders, ", ") + ")"

	params := map[string]any{
		"limit":  limit,
		"offset": offset,
	}
	maps.Copy(params, mailboxParams)

	messageWhere := buildMessageWhere(&filters, params)
	stateJoin := buildStateJoin(&filters, userID, params)

	// SQL-only path: no FTS terms, only structured filters
	if !hasFTSTerms {
		return structuredSearch(ctx, app, inClause, messageWhere, stateJoin, params, limit, offset)
	}

	// FTS path (possibly with additional structured filters). The two FTS
	// indexes have different columns: fts_mail_threads has no body_text column,
	// so the Body (hasWords) terms only go to the messages query. A body-only
	// search therefore has an empty thread query — we drop that UNION arm rather
	// than run an invalid empty MATCH.
	ftsThreads := buildThreadFTSQuery(q, filters.Exclude)
	ftsMessages := buildMessageFTSQuery(q, filters.HasWords, filters.Exclude)
	if ftsThreads == "" && ftsMessages == "" {
		if !hasStructuredFilters(&filters) {
			return nil, 0, nil
		}
		return structuredSearch(ctx, app, inClause, messageWhere, stateJoin, params, limit, offset)
	}

	// Only bind a param when its UNION arm is actually present in the SQL — dbx
	// rejects named params that don't appear in the query (which is exactly the
	// body-only case, where the thread arm is dropped).
	if ftsThreads != "" {
		params["ftsThreads"] = ftsThreads
	}
	if ftsMessages != "" {
		params["ftsMessages"] = ftsMessages
	}

	// When message-level filters are active, use EXISTS to avoid row multiplication
	msgExistsClause := ""
	if messageWhere != "" {
		msgExistsClause = " AND EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread = t.id" + messageWhere + ")"
	}

	threadQuery := `
		SELECT
			t.id as thread_id,
			ts.id as state_id,
			t.subject,
			highlight(fts_mail_threads, 1, '<mark>', '</mark>') as subject_highlight,
			snippet(fts_mail_threads, 2, '<mark>', '</mark>', '...', 40) as snippet_highlight,
			t.latest_date,
			t.participants,
			t.message_count,
			t.mailbox as mailbox_id,
			` + threadHasAttachmentsExpr + ` as has_attachments,
			fts_mail_threads.rank
		FROM fts_mail_threads
		JOIN mail_threads t ON t.id = fts_mail_threads.record_id` + stateJoin + `
		WHERE fts_mail_threads MATCH {:ftsThreads}
		AND t.mailbox IN ` + inClause + msgExistsClause

	messageQuery := `
		SELECT
			t.id as thread_id,
			ts.id as state_id,
			t.subject,
			'' as subject_highlight,
			snippet(fts_mail_messages, 5, '<mark>', '</mark>', '...', 40) as snippet_highlight,
			t.latest_date,
			t.participants,
			t.message_count,
			t.mailbox as mailbox_id,
			` + threadHasAttachmentsExpr + ` as has_attachments,
			fts_mail_messages.rank
		FROM fts_mail_messages
		JOIN mail_messages m ON m.id = fts_mail_messages.record_id
		JOIN mail_threads t ON t.id = m.thread` + stateJoin + `
		WHERE fts_mail_messages MATCH {:ftsMessages}
		AND t.mailbox IN ` + inClause + messageWhere

	unionBody := ftsUnion(ftsThreads != "", threadQuery, ftsMessages != "", messageQuery)

	combinedQuery := `
		SELECT thread_id,
			   MAX(state_id) as state_id,
			   MAX(subject) as subject,
			   MAX(subject_highlight) as subject_highlight,
			   MAX(snippet_highlight) as snippet_highlight,
			   MAX(latest_date) as latest_date,
			   MAX(participants) as participants,
			   MAX(message_count) as message_count,
			   MAX(mailbox_id) as mailbox_id,
			   MAX(has_attachments) as has_attachments
		FROM (
			` + unionBody + `
		)
		GROUP BY thread_id
		ORDER BY MIN(rank)
		LIMIT {:limit} OFFSET {:offset}
	`

	var results []searchResultRow
	err = app.DB().NewQuery(combinedQuery).WithContext(ctx).Bind(dbx.Params(params)).All(&results)
	if err != nil {
		if ctx.Err() != nil {
			return nil, 0, ctx.Err()
		}
		searchLog.ErrorContext(ctx, "FTS search query failed", "error", err, "query", q)
		return nil, 0, router.NewApiError(http.StatusInternalServerError, "Search failed", nil)
	}

	total := len(results)
	if len(results) >= limit {
		countThreadArm := `
				SELECT t.id as thread_id
				FROM fts_mail_threads
				JOIN mail_threads t ON t.id = fts_mail_threads.record_id` + stateJoin + `
				WHERE fts_mail_threads MATCH {:ftsThreads}
				AND t.mailbox IN ` + inClause + msgExistsClause
		countMessageArm := `
				SELECT t.id as thread_id
				FROM fts_mail_messages
				JOIN mail_messages m ON m.id = fts_mail_messages.record_id
				JOIN mail_threads t ON t.id = m.thread` + stateJoin + `
				WHERE fts_mail_messages MATCH {:ftsMessages}
				AND t.mailbox IN ` + inClause + messageWhere
		var countArms []string
		if ftsThreads != "" {
			countArms = append(countArms, countThreadArm)
		}
		if ftsMessages != "" {
			countArms = append(countArms, countMessageArm)
		}
		countQuery := `
			SELECT COUNT(DISTINCT thread_id) as total FROM (
				` + strings.Join(countArms, "\n\t\t\t\tUNION\n\t\t\t\t") + `
			)
		`
		var countResult struct {
			Total int `db:"total"`
		}
		countParams := map[string]any{}
		// Bind only the arms present in the count SQL (same dbx constraint as
		// the main query).
		if ftsThreads != "" {
			countParams["ftsThreads"] = ftsThreads
		}
		if ftsMessages != "" {
			countParams["ftsMessages"] = ftsMessages
		}
		maps.Copy(countParams, mailboxParams)
		// Copy filter params needed for WHERE clauses
		for k, v := range params {
			if k != "limit" && k != "offset" && k != "ftsThreads" && k != "ftsMessages" {
				countParams[k] = v
			}
		}
		if err := app.DB().NewQuery(countQuery).WithContext(ctx).Bind(dbx.Params(countParams)).One(&countResult); err == nil {
			total = countResult.Total
		}
	} else if offset > 0 {
		total = offset + len(results)
	}

	return results, total, nil
}

// structuredSearch runs a SQL-only search (no FTS) when only structured filters
// are present. Returns rows and a total rather than writing a response so
// searchMailResultRows can call it on both the HTTP and in-process paths.
func structuredSearch(
	ctx context.Context,
	app core.App,
	inClause, messageWhere, stateJoin string,
	params map[string]any,
	limit, offset int,
) ([]searchResultRow, int, error) {
	query := `
		SELECT DISTINCT
			t.id as thread_id,
			ts.id as state_id,
			t.subject,
			'' as subject_highlight,
			t.snippet as snippet_highlight,
			t.latest_date,
			t.participants,
			t.message_count,
			t.mailbox as mailbox_id,
			` + threadHasAttachmentsExpr + ` as has_attachments
		FROM mail_threads t
		JOIN mail_messages m ON m.thread = t.id` + stateJoin + `
		WHERE t.mailbox IN ` + inClause + messageWhere + `
		ORDER BY t.latest_date DESC
		LIMIT {:limit} OFFSET {:offset}
	`

	var results []searchResultRow
	err := app.DB().NewQuery(query).WithContext(ctx).Bind(dbx.Params(params)).All(&results)
	if err != nil {
		if ctx.Err() != nil {
			return nil, 0, ctx.Err()
		}
		searchLog.ErrorContext(ctx, "structured search failed", "error", err)
		return nil, 0, router.NewApiError(http.StatusInternalServerError, "Search failed", nil)
	}

	total := len(results)
	if len(results) >= limit {
		countQuery := `
			SELECT COUNT(DISTINCT t.id) as total
			FROM mail_threads t
			JOIN mail_messages m ON m.thread = t.id` + stateJoin + `
			WHERE t.mailbox IN ` + inClause + messageWhere + `
		`
		countParams := make(map[string]any)
		for k, v := range params {
			if k != "limit" && k != "offset" {
				countParams[k] = v
			}
		}
		var countResult struct {
			Total int `db:"total"`
		}
		if err := app.DB().NewQuery(countQuery).WithContext(ctx).Bind(dbx.Params(countParams)).One(&countResult); err == nil {
			total = countResult.Total
		}
	} else if offset > 0 {
		total = offset + len(results)
	}

	return results, total, nil
}

// getUserMailboxIDs returns the mailbox IDs the user has access to. If mailboxID
// is provided, it filters to just that mailbox (after verifying access).
// Single-org: membership rows point at the user directly, so this is one query.
func getUserMailboxIDs(app core.App, userID, mailboxID string) ([]string, error) {
	allMailboxIDs, err := userMailboxIDs(app, userID)
	if err != nil {
		return nil, err
	}

	if mailboxID != "" {
		if slices.Contains(allMailboxIDs, mailboxID) {
			return []string{mailboxID}, nil
		}
		return nil, nil
	}

	return allMailboxIDs, nil
}
