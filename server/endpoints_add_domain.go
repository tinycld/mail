package mail

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	validation "github.com/pocketbase/ozzo-validation/v4"

	"tinycld.org/core/maildomains"
	"tinycld.org/packages/mail/api"
)

// domainExistsCode marks a 409 whose cause is a mail_domains row this
// deployment already holds, so a client can tell it from the provider-side
// duplicate, which is also a 409.
const domainExistsCode = "domain_exists"

// handleAddDomain enrolls a domain with the mail provider and then creates the
// mail_domains row.
//
// Enrollment runs FIRST and a failure creates nothing. The previous flow was a
// bare client-side insert that never contacted the provider, which left rows
// the provider had never heard of: they displayed as verified and every send
// from them failed. A row that exists is now a row the provider knows.
//
// Where another process holds the provider account token, the enrollment call
// travels to it through the maildomains seam. This handler cannot tell the
// difference, and must not be able to.
func handleAddDomain(app core.App) func(*core.RequestEvent) error {
	return func(re *core.RequestEvent) error {
		if err := verifyAdmin(re.Auth); err != nil {
			return re.ForbiddenError("only admins or owners can add domains", err)
		}

		var body struct {
			Domain string `json:"domain"`
		}
		if err := re.BindBody(&body); err != nil {
			return re.BadRequestError("Invalid request body", err)
		}
		domain := strings.ToLower(strings.TrimSpace(body.Domain))
		if domain == "" {
			return re.BadRequestError("domain is required", nil)
		}

		// Checked before the provider is asked: a re-add of this deployment's
		// own row must read as "already added" to the caller, which a
		// provider-side duplicate (another deployment on a shared provider
		// account) must not.
		// The existing row's id rides along in the error's params, so a
		// client that retries an interrupted add can go on to verify it.
		if existing, _ := app.FindFirstRecordByData("mail_domains", "domain", domain); existing != nil {
			return router.NewApiError(http.StatusConflict,
				"That domain is already added.",
				validation.Errors{"domain": validation.NewError(domainExistsCode, "That domain is already added.").
					SetParams(map[string]any{"id": existing.Id})})
		}

		rec, err := maildomains.Current(app).AddDomain(re.Request.Context(), domain)
		var refused *maildomains.RefusedError
		switch {
		case errors.As(err, &refused):
			// The registrar declined the name on purpose, and its message is
			// written for the admin. It rides on the domain field so the add
			// form shows it beside the input, like domain_exists above.
			return router.NewApiError(http.StatusConflict, refused.Message,
				validation.Errors{"domain": validation.NewError(refused.Code, refused.Message)})
		case errors.Is(err, maildomains.ErrDomainAlreadyEnrolled):
			return router.NewApiError(http.StatusConflict,
				"That domain is already configured on this host.", err)
		case errors.Is(err, maildomains.ErrNotConfigured):
			return router.NewApiError(http.StatusServiceUnavailable,
				"Mail domain provisioning is not configured for this deployment.", err)
		case err != nil:
			// Don't leak raw provider text for the generic case — it may name
			// the provider or its API shape, neither of which an org admin can
			// act on.
			return router.NewApiError(http.StatusBadGateway,
				"Failed to enroll the domain with the mail provider.", err)
		}

		col, err := app.FindCollectionByNameOrId("mail_domains")
		if err != nil {
			return re.InternalServerError("mail_domains collection missing", err)
		}

		provider := newProviderFromSystem(app)
		outbound := api.OutboundCheckResult{
			Enrolled:   "yes",
			SPF:        rec.SPFVerified,
			DKIM:       rec.DKIMVerified,
			ReturnPath: rec.ReturnPathVerified,
			// MXHost is known at enrollment time even though the MX check
			// itself hasn't run yet (see the comment below) — it's a pure
			// function of the configured provider, not a lookup result, so the
			// admin sees what to publish before ever pressing Verify.
			MXHost:               expectedInboundMXHost(app, provider),
			DKIMHost:             rec.DKIMHost,
			DKIMTextValue:        rec.DKIMTextValue,
			ReturnPathDomain:     rec.ReturnPathDomain,
			ReturnPathCNAMEValue: rec.ReturnPathCNAMEValue,
		}

		providerName, providerConfigured := describeProvider(provider)

		// MX and Provider are left at their zero values: those checks
		// genuinely have not run yet, and the UI already renders zero-value
		// checks as unverified, which is accurate at enrollment time.
		details := &api.VerificationDetails{
			ProviderConfigured: providerConfigured,
			ProviderName:       providerName,
			Outbound:           outbound,
		}

		record := core.NewRecord(col)
		record.Set("domain", domain)
		// Enrollment succeeded but nothing has been verified yet — MX and the
		// provider's inbound-domain check haven't run, so those stay false
		// until the admin publishes DNS and verifies. The outbound flags below
		// are what the provider itself reported at enrollment time.
		record.Set("verified", false)
		record.Set("mx_verified", false)
		record.Set("inbound_domain_verified", false)
		record.Set("spf_verified", rec.SPFVerified)
		record.Set("dkim_verified", rec.DKIMVerified)
		record.Set("return_path_verified", rec.ReturnPathVerified)
		// verification_details must be populated here, not left for the first
		// Verify press: it is the field the settings UI reads to show the DNS
		// records the admin must publish, and a row with none looks like a
		// domain with nothing to configure.
		record.Set("verification_details", details)
		record.Set("provider_domain_metadata", providerDomainMetadata{
			Postmark: &postmarkDomainMetadata{
				DomainID:           rec.ID,
				CheckedAt:          time.Now().UTC().Format(time.RFC3339Nano),
				Enrolled:           boolPtr(true),
				SPFVerified:        boolPtr(rec.SPFVerified),
				DKIMVerified:       boolPtr(rec.DKIMVerified),
				ReturnPathVerified: boolPtr(rec.ReturnPathVerified),
			},
		})
		if err := app.Save(record); err != nil {
			return re.InternalServerError("Failed to save domain", err)
		}

		return re.JSON(http.StatusOK, api.AddDomainResponse{
			ID:      record.Id,
			Domain:  domain,
			Records: &outbound,
		})
	}
}
