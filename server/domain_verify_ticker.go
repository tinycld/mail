package mail

import (
	"context"
	"math/rand"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/readonly"
)

const (
	domainReverifyInterval = 1 * time.Hour
	domainReverifyDelay    = 30 * time.Second
	domainReverifyJitter   = 5 * time.Minute
	domainReverifyTimeout  = 30 * time.Second
)

// startDomainReverifyLoop runs an hourly re-check of any mail_domains rows
// that are not yet fully verified: `verified` covers receiving only, so a row
// that receives but cannot send (SPF, DKIM or Return-Path still failing) is
// re-checked too. Fully verified rows are skipped — a user clicks
// Verify again if they change DNS after success. Cancels cleanly when ctx is
// done (hooked to OnTerminate in register.go).
func startDomainReverifyLoop(ctx context.Context, app core.App) {
	initialDelay := domainReverifyDelay + time.Duration(rand.Int63n(int64(domainReverifyJitter)))
	timer := time.NewTimer(initialDelay)
	select {
	case <-ctx.Done():
		timer.Stop()
		return
	case <-timer.C:
	}

	reverifyUnconfirmedDomains(ctx, app)

	ticker := time.NewTicker(domainReverifyInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			reverifyUnconfirmedDomains(ctx, app)
		}
	}
}

func reverifyUnconfirmedDomains(ctx context.Context, app core.App) {
	// A read-only server is waiting to be replaced; a row it stamps now is
	// lost if the next build rolls back. The next hourly run re-checks it.
	if readonly.Active(app) {
		return
	}
	// The same guard handleVerifyDomain applies, and for the same reason: with
	// no provider configured every check fails for a cause that is not the
	// admin's DNS, and persisting those failures stamps each row with a
	// misleading verdict. The endpoint returns a targeted 400; the ticker has
	// nobody to answer, so it simply does not run.
	if !newProviderFromSystem(app).Configured() {
		return
	}

	records, err := app.FindRecordsByFilter(
		"mail_domains",
		"verified = false || spf_verified = false || dkim_verified = false || return_path_verified = false",
		"",
		0,
		0,
	)
	if err != nil {
		app.Logger().Warn("mail: failed to list unverified domains for reverify", "error", err)
		return
	}
	if len(records) == 0 {
		return
	}

	app.Logger().Info("mail: reverifying unconfirmed domains", "count", len(records))
	for _, record := range records {
		if ctx.Err() != nil || readonly.Active(app) {
			return
		}
		runCtx, cancel := context.WithTimeout(ctx, domainReverifyTimeout)
		if _, err := verifyDomainRecord(runCtx, app, record); err != nil {
			app.Logger().Warn("mail: reverify failed",
				"domain", record.GetString("domain"),
				"error", err)
		}
		cancel()
	}
}
