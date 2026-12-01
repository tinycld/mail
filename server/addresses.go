package mail

import (
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/dbx"
	validation "github.com/pocketbase/ozzo-validation/v4"
	"tinycld.org/core/logging"
)

var addressLog = logging.ForPackage("mail")

// Domain coverage: who gets an automatic address on a domain: every person,
// the members of the domain's coverage_groups, or only the people an admin
// adds.
const (
	coverageEveryone = "everyone"
	coverageGroups   = "groups"
	coverageManual   = "manual"
)

// ruleDomainFilter and ruleDomainRelFilter are the only SQL spellings of "a
// domain with a rule", on mail_domains and through a domain relation. Keep
// them in step with domainHasRule.
const (
	ruleDomainFilter    = "(coverage = '" + coverageEveryone + "' || coverage = '" + coverageGroups + "')"
	ruleDomainRelFilter = "(domain.coverage = '" + coverageEveryone + "' || domain.coverage = '" + coverageGroups + "')"
)

// An address row is either added by hand (manual) or written by the
// reconciler from a domain rule (rule). Rule rows belong to the server.
const (
	addressSourceManual = "manual"
	addressSourceRule   = "rule"
)

var errAddressNotFound = errors.New("address not found")

// resolvedAddress is one mail_addresses row with the inbox it delivers to and
// the domain it is on.
type resolvedAddress struct {
	Address *core.Record
	Mailbox *core.Record
	Domain  *core.Record
}

// Email returns the full address, local@domain.
func (r *resolvedAddress) Email() string {
	return addressText(r.Address, r.Domain)
}

var localPartPattern = regexp.MustCompile(`^[a-z0-9._-]{1,64}$`)

// checkMailboxLocalPart refuses an inbox address that its primary address row
// could not hold, so a saved inbox always has a routable address.
func checkMailboxLocalPart(local string) error {
	if !localPartPattern.MatchString(local) {
		return validation.NewError("invalid_address",
			fmt.Sprintf("%s is not a valid mailbox address: use lowercase letters, numbers, dots, hyphens and underscores", local))
	}
	return nil
}

// onField puts a refusal under the form field it belongs to. PocketBase hides
// every hook error except validation.Errors, so without this an API client
// sees only "Something went wrong". Other errors (database failures) pass
// through unchanged.
func onField(field string, err error) error {
	var refusal validation.Error
	if errors.As(err, &refusal) {
		return validation.Errors{field: refusal}
	}
	return err
}

func normalizeLocalPart(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

// domainHasRule reports whether a domain gives addresses automatically, so a
// person's email name is reserved on it. On a groups domain the name is
// reserved for every person, member or not: joining a group must never find
// the name already taken.
func domainHasRule(domain *core.Record) bool {
	c := domain.GetString("coverage")
	return c == coverageEveryone || c == coverageGroups
}

// notFoundOr reports a missing row as errAddressNotFound and passes any other
// error through. Only a missing row means "no such address": a database
// failure must reach the caller as one, so mail is retried, not bounced or
// dropped.
func notFoundOr(err error, what string) error {
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: %s", errAddressNotFound, what)
	}
	return fmt.Errorf("%s: %w", what, err)
}

// resolveAddress is the one lookup for "which inbox owns local@domain", used
// to send as an address and to log in with one. It reads mail_addresses only;
// plus-tag stripping is the caller's job. It returns errAddressNotFound when a
// row is missing or is a group address; other errors are database failures.
//
// A group address is never a sender or a login, so it is reported as not
// found here. Inbound mail is routed through deliveryTargets, which also
// resolves group addresses.
func resolveAddress(app core.App, localPart, domainName string) (*resolvedAddress, error) {
	address, domain, err := findAddress(app, localPart, domainName)
	if err != nil {
		return nil, err
	}
	if isGroupAddress(address) {
		return nil, fmt.Errorf("%w: %s is a group address", errAddressNotFound, addressText(address, domain))
	}
	mailbox, err := inboxOfAddress(app, address, domain)
	if err != nil {
		return nil, err
	}
	return &resolvedAddress{Address: address, Mailbox: mailbox, Domain: domain}, nil
}

// findAddress returns the row for local@domain, of an inbox or of a group,
// with its domain. errAddressNotFound means there is no such row.
func findAddress(app core.App, localPart, domainName string) (address, domain *core.Record, err error) {
	local := normalizeLocalPart(localPart)
	name := strings.ToLower(strings.TrimSpace(domainName))
	if local == "" || name == "" {
		return nil, nil, errAddressNotFound
	}
	domain, err = app.FindFirstRecordByFilter("mail_domains", "domain = {:domain}", dbx.Params{"domain": name})
	if err != nil {
		return nil, nil, notFoundOr(err, "domain "+name)
	}
	address, err = findAddressRow(app, local, domain.Id)
	if err != nil {
		return nil, nil, err
	}
	if address == nil {
		return nil, nil, fmt.Errorf("%w: %s@%s", errAddressNotFound, local, name)
	}
	return address, domain, nil
}

// inboxOfAddress loads the inbox an inbox address delivers to.
func inboxOfAddress(app core.App, address, domain *core.Record) (*core.Record, error) {
	mailbox, err := app.FindRecordById("mail_mailboxes", address.GetString("mailbox"))
	if err != nil {
		return nil, notFoundOr(err, "mailbox of "+addressText(address, domain))
	}
	return mailbox, nil
}

func addressText(address, domain *core.Record) string {
	return address.GetString("local_part") + "@" + domain.GetString("domain")
}

// loadResolvedAddress loads an address row by id with its inbox and domain.
// Like resolveAddress, errAddressNotFound means a missing row or a group
// address.
func loadResolvedAddress(app core.App, addressID string) (*resolvedAddress, error) {
	address, err := app.FindRecordById("mail_addresses", addressID)
	if err != nil {
		return nil, notFoundOr(err, "address "+addressID)
	}
	if isGroupAddress(address) {
		return nil, fmt.Errorf("%w: address %s is a group address", errAddressNotFound, addressID)
	}
	domain, err := app.FindRecordById("mail_domains", address.GetString("domain"))
	if err != nil {
		return nil, notFoundOr(err, "domain of address "+addressID)
	}
	mailbox, err := app.FindRecordById("mail_mailboxes", address.GetString("mailbox"))
	if err != nil {
		return nil, notFoundOr(err, "mailbox of address "+addressID)
	}
	return &resolvedAddress{Address: address, Mailbox: mailbox, Domain: domain}, nil
}

// findAddressRow returns the row for (localPart, domainID), or nil when there
// is none. localPart must already be normalized.
func findAddressRow(app core.App, localPart, domainID string) (*core.Record, error) {
	row, err := app.FindFirstRecordByFilter("mail_addresses",
		"local_part = {:local} && domain = {:domain}",
		dbx.Params{"local": localPart, "domain": domainID})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("address lookup failed: %w", err)
	}
	return row, nil
}

// checkAddressAvailable refuses an address that another row already holds, or
// that is a person's email name on a domain with a rule. mailboxID is the inbox
// the address would deliver to ("" for an inbox not yet saved); selfID is the
// row being updated ("" on create).
func checkAddressAvailable(app core.App, localPart, domainID, mailboxID, selfID string) error {
	existing, err := findAddressRow(app, localPart, domainID)
	if err != nil {
		return err
	}
	if existing != nil && existing.Id != selfID {
		if mailboxID != "" && existing.GetString("mailbox") == mailboxID {
			return validation.NewError("address_taken",
				fmt.Sprintf("%s is already an added address of this inbox: remove that added address first", localPart))
		}
		return validation.NewError("address_taken", fmt.Sprintf("%s is already an address on this domain", localPart))
	}
	domain, err := app.FindRecordById("mail_domains", domainID)
	if err != nil {
		return fmt.Errorf("unknown domain: %w", err)
	}
	if !domainHasRule(domain) {
		return nil
	}
	owner, err := app.FindFirstRecordByFilter("mail_identities", "email_name = {:name} && retired != true", dbx.Params{"name": localPart})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("identity lookup failed: %w", err)
	}
	// An identity without an inbox (it is being repaired) hands the name out
	// nowhere yet, and its repair must be able to create the inbox on it.
	if owner.GetString("inbox") != "" && owner.GetString("inbox") != mailboxID {
		return validation.NewError("address_reserved",
			fmt.Sprintf("%s is reserved on %s: it is a person's email name, and the domain's rule keeps that name for them",
				localPart, domain.GetString("domain")))
	}
	return nil
}

// savePrimaryAddress writes the inbox's own address (mail_mailboxes.address on
// mail_mailboxes.domain) as its primary row, creating or moving that row.
func savePrimaryAddress(app core.App, mailbox *core.Record) error {
	row, err := app.FindFirstRecordByFilter("mail_addresses",
		"mailbox = {:mailbox} && is_primary = true", dbx.Params{"mailbox": mailbox.Id})
	if errors.Is(err, sql.ErrNoRows) {
		col, err := app.FindCollectionByNameOrId("mail_addresses")
		if err != nil {
			return err
		}
		row = core.NewRecord(col)
		row.Set("mailbox", mailbox.Id)
		row.Set("source", addressSourceManual)
		row.Set("is_primary", true)
	} else if err != nil {
		return err
	}
	row.Set("local_part", normalizeLocalPart(mailbox.GetString("address")))
	row.Set("domain", mailbox.GetString("domain"))
	return app.Save(row)
}

// applyDomainDefaults gives a new domain a rank after every existing domain.
// The first domain gives everyone an address (so the first users get one with
// no extra step); every later domain starts as "only people I add", so adding
// a domain never hands out addresses until an admin chooses to.
func applyDomainDefaults(app core.App, domain *core.Record) error {
	var stats struct {
		Count   int `db:"count"`
		MaxRank int `db:"max_rank"`
	}
	err := app.DB().NewQuery("SELECT COUNT(*) AS count, COALESCE(MAX(`rank`), 0) AS max_rank FROM mail_domains").One(&stats)
	if err != nil {
		return fmt.Errorf("read domain ranks: %w", err)
	}
	if domain.GetString("coverage") == "" {
		if stats.Count == 0 {
			domain.Set("coverage", coverageEveryone)
		} else {
			domain.Set("coverage", coverageManual)
		}
	}
	if domain.GetInt("rank") == 0 {
		domain.Set("rank", stats.MaxRank+1)
	}
	return nil
}

// registerAddressHooks keeps mail_addresses consistent with the mailboxes and
// legacy aliases that feed it, and guards the rows the server owns.
func registerAddressHooks(app core.App) {
	app.OnRecordCreate("mail_domains").BindFunc(func(e *core.RecordEvent) error {
		if err := applyDomainDefaults(e.App, e.Record); err != nil {
			return err
		}
		return e.Next()
	})

	app.OnRecordCreate("mail_addresses").BindFunc(func(e *core.RecordEvent) error {
		local := normalizeLocalPart(e.Record.GetString("local_part"))
		e.Record.Set("local_part", local)
		if err := checkAddressAvailable(e.App, local, e.Record.GetString("domain"), e.Record.GetString("mailbox"), ""); err != nil {
			return onField("local_part", err)
		}
		return e.Next()
	})
	app.OnRecordUpdate("mail_addresses").BindFunc(func(e *core.RecordEvent) error {
		local := normalizeLocalPart(e.Record.GetString("local_part"))
		e.Record.Set("local_part", local)
		if err := checkAddressAvailable(e.App, local, e.Record.GetString("domain"), e.Record.GetString("mailbox"), e.Record.Id); err != nil {
			return onField("local_part", err)
		}
		return e.Next()
	})

	// Through the API an admin may only add or remove hand-made, non-primary
	// addresses: rule rows follow the domain's rule, a primary row follows
	// its mailbox's address, and only the reconciler records which group gave
	// an address. No update hook is needed: the collection's update rule is
	// superuser-only.
	app.OnRecordCreateRequest("mail_addresses").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.Auth == nil || !e.Auth.IsSuperuser() {
			e.Record.Set("source", addressSourceManual)
			e.Record.Set("is_primary", false)
			e.Record.Set("via_group", "")
		}
		return e.Next()
	})
	app.OnRecordDeleteRequest("mail_addresses").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.Auth != nil && e.Auth.IsSuperuser() {
			return e.Next()
		}
		if e.Record.GetString("source") == addressSourceRule {
			return e.ForbiddenError("This address comes from its domain's rule. To remove it, change who gets an address on that domain.", nil)
		}
		if e.Record.GetBool("is_primary") {
			return e.ForbiddenError("This is the inbox's main address. Change the inbox's address instead.", nil)
		}
		return e.Next()
	})

	app.OnRecordCreate("mail_mailboxes").BindFunc(func(e *core.RecordEvent) error {
		local := normalizeLocalPart(e.Record.GetString("address"))
		e.Record.Set("address", local)
		if err := checkMailboxLocalPart(local); err != nil {
			return onField("address", err)
		}
		if err := checkAddressAvailable(e.App, local, e.Record.GetString("domain"), "", ""); err != nil {
			return onField("address", err)
		}
		return e.Next()
	})
	app.OnRecordAfterCreateSuccess("mail_mailboxes").BindFunc(func(e *core.RecordEvent) error {
		if err := savePrimaryAddress(e.App, e.Record); err != nil {
			addressLog.Error("a new mailbox has no address row", "mailbox", e.Record.Id, "error", err)
		}
		return e.Next()
	})
	app.OnRecordUpdate("mail_mailboxes").BindFunc(func(e *core.RecordEvent) error {
		local := normalizeLocalPart(e.Record.GetString("address"))
		e.Record.Set("address", local)
		original := e.Record.Original()
		if original.GetString("address") == local && original.GetString("domain") == e.Record.GetString("domain") {
			return e.Next()
		}
		if err := checkMailboxLocalPart(local); err != nil {
			return onField("address", err)
		}
		primaryID := ""
		row, err := e.App.FindFirstRecordByFilter("mail_addresses",
			"mailbox = {:mailbox} && is_primary = true", dbx.Params{"mailbox": e.Record.Id})
		if err == nil {
			primaryID = row.Id
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err := checkAddressAvailable(e.App, local, e.Record.GetString("domain"), e.Record.Id, primaryID); err != nil {
			return onField("address", err)
		}
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("mail_mailboxes").BindFunc(func(e *core.RecordEvent) error {
		original := e.Record.Original()
		if original.GetString("address") != e.Record.GetString("address") ||
			original.GetString("domain") != e.Record.GetString("domain") {
			if err := savePrimaryAddress(e.App, e.Record); err != nil {
				addressLog.Error("could not move a mailbox's address row", "mailbox", e.Record.Id, "error", err)
			}
			// The old address may now be a rule address of the inbox's owner.
			reconcileInboxOwner(e.App, e.Record.Id)
		}
		return e.Next()
	})

	// Released clients still write mail_mailbox_aliases. Mirror those writes
	// so their aliases route; an alias uses its mailbox's domain.
	app.OnRecordCreate("mail_mailbox_aliases").BindFunc(func(e *core.RecordEvent) error {
		local := normalizeLocalPart(e.Record.GetString("address"))
		e.Record.Set("address", local)
		mailbox, err := e.App.FindRecordById("mail_mailboxes", e.Record.GetString("mailbox"))
		if err != nil {
			return fmt.Errorf("alias references unknown mailbox: %w", err)
		}
		if err := checkAddressAvailable(e.App, local, mailbox.GetString("domain"), mailbox.Id, ""); err != nil {
			return onField("address", err)
		}
		return e.Next()
	})
	app.OnRecordAfterCreateSuccess("mail_mailbox_aliases").BindFunc(func(e *core.RecordEvent) error {
		if err := mirrorLegacyAlias(e.App, e.Record); err != nil {
			addressLog.Error("a legacy alias has no address row", "alias", e.Record.Id, "error", err)
		}
		return e.Next()
	})
	app.OnRecordAfterDeleteSuccess("mail_mailbox_aliases").BindFunc(func(e *core.RecordEvent) error {
		if err := removeLegacyAlias(e.App, e.Record); err != nil {
			addressLog.Error("a deleted legacy alias still has an address row", "alias", e.Record.Id, "error", err)
		}
		return e.Next()
	})
}

func mirrorLegacyAlias(app core.App, alias *core.Record) error {
	mailbox, err := app.FindRecordById("mail_mailboxes", alias.GetString("mailbox"))
	if err != nil {
		return err
	}
	col, err := app.FindCollectionByNameOrId("mail_addresses")
	if err != nil {
		return err
	}
	row := core.NewRecord(col)
	row.Set("local_part", alias.GetString("address"))
	row.Set("domain", mailbox.GetString("domain"))
	row.Set("mailbox", mailbox.Id)
	row.Set("source", addressSourceManual)
	return app.Save(row)
}

// findLegacyAliasRow finds the manual, non-primary address row an alias was
// mirrored to. It matches on the inbox, not its current domain: the inbox may
// have moved domains since the alias was mirrored.
func findLegacyAliasRow(app core.App, alias *core.Record) (*core.Record, error) {
	return app.FindFirstRecordByFilter("mail_addresses",
		"mailbox = {:mailbox} && local_part = {:local} && source = {:source} && is_primary = false",
		dbx.Params{"mailbox": alias.GetString("mailbox"), "local": normalizeLocalPart(alias.GetString("address")), "source": addressSourceManual})
}

func removeLegacyAlias(app core.App, alias *core.Record) error {
	row, err := findLegacyAliasRow(app, alias)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return app.Delete(row)
}
