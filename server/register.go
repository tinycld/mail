package mail

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/mrz1836/postmark"
	"tinycld.org/core/appstate"
	"tinycld.org/core/audit"
	"tinycld.org/core/authidentity"
	"tinycld.org/core/background"
	"tinycld.org/core/coreserver"
	"tinycld.org/core/deliveryevents"
	"tinycld.org/core/maildomains"
	"tinycld.org/core/oauth"
	"tinycld.org/core/offboard"
	"tinycld.org/core/outboundstats"
	"tinycld.org/core/quota"
	"tinycld.org/core/search"
	"tinycld.org/core/sendercontainment"
	"tinycld.org/core/syscfg"
	"tinycld.org/packages/mail/api"
)

// Register composes the mail server — the package's single entry point,
// called by the generator's package_extensions.go in EVERY composition. Mail
// is the rare package whose composition genuinely differs when it does not own
// its own runtime wiring, so it DETECTS that (coreserver.GetEmbeddedContext —
// the single-Register contract) to pick where its protocol listeners come from:
//
//   - No EmbeddedContext (registerMailListeners): the IMAP / SMTP-submission /
//     inbound-SMTP servers use a listener inherited by name from a supervisor
//     that holds the public ports, when there is one, and otherwise bind the
//     ports themselves. Mail terminates TLS itself on this path.
//   - An EmbeddedContext: the embedding process owns the ports and this
//     process must NEVER bind one. The embedder terminates TLS on :993/:465
//     and fronts :25, forwarding plaintext over pre-bound sockets injected
//     through the EmbeddedContext (injected_listeners.go serves exactly
//     those; none injected = no listeners, e.g. an embedder running no mail
//     at all).
func Register(app *pocketbase.PocketBase) {
	registerShared(app)
	if ec, ok := coreserver.GetEmbeddedContext(app); ok {
		registerInjectedListeners(app, InjectedListeners{
			IMAP:       ec.Mail.IMAP,
			Submission: ec.Mail.Submission,
			InboundMX:  ec.Mail.InboundMX,
		})
		return
	}
	registerMailListeners(app)
}

// registerShared is the single source of truth for what BOTH compositions run.
func registerShared(app *pocketbase.PocketBase) {
	// Work the hooks, the tickers and the IMAP fetcher move off the request
	// goroutine; the app's terminate waits for it.
	jobs := background.For(app, "mail")

	// What an OAuth token may reach in this package. Core knows nothing about
	// it until this runs; see oauth.Package for the shape.
	oauth.RegisterPackage(oauthPackage())

	// A person may sign in with any address of their own inbox: on the
	// sign-in screen and in a mail app (IMAP, SMTP).
	authidentity.RegisterResolver("mail", addressOwner)

	// Mail's contribution to the federated GET /api/search.
	search.RegisterSources(searchSource())

	// Storage ceilings: message bodies are real disk. No owner field —
	// a mailbox is shared by its members, so a message is not chargeable to
	// any one of them — which means these bytes count toward the ORG total
	// only, never a per-user one. core/quota binds the enforcement.
	quota.RegisterSources(quota.Source{
		Slug:       "mail",
		Collection: "mail_messages",
		SizeField:  "total_size",
	})

	// How much this deployment has sent, for whoever composed the app to read
	// if they need it. We report the number and learn nothing about what is
	// decided with it — see outboundstats.
	outboundstats.Register("mail", sendsSince)

	// The composition that received a provider notification may not be
	// this package's own webhook; it hands the event over through core.
	deliveryevents.Register("mail", applyDeliveryEvent)

	// Whoever judges this deployment's sending can find and contain the one
	// account behind most failures through core, without naming mail.
	registerSenderContainment(sendercontainment.Default())

	// Audit logging for mail collections
	audit.RegisterCollection(app, "mail_domains", &audit.CollectionConfig{
		ExtractLabel: audit.LabelFromField("domain"),
	})

	audit.RegisterCollection(app, "mail_mailboxes", &audit.CollectionConfig{
		ExtractLabel: audit.LabelFromField("address"),
	})

	audit.RegisterCollection(app, "mail_mailbox_members", &audit.CollectionConfig{})

	// A group can be a member of a shared inbox. Declares the grant table to
	// core before core's groups.Register binds the expander, and refuses edits
	// of derived rows before the last-owner guard runs.
	registerMailboxMemberGroups(app)

	// A shared mailbox must never lose its last owner (self-demotion or row
	// delete) — an ownerless mailbox is unmanageable. Server backstop for the
	// drawer's client-side checks.
	registerMailboxLastOwnerGuard(app)
	registerSentByGuard(app)
	// Pins created_by, which the members bootstrap rule trusts to decide who
	// may become a new shared mailbox's first owner.
	registerMailboxCreatorGuard(app)
	// A shared mailbox whose only owner leaves must get a new owner, and a
	// direct users delete must not strip one away. The leaver's personal
	// mailbox goes with the account on both paths. See offboard.go.
	offboard.RegisterHandler("mail", offboardMail)
	registerSoleOwnerDeleteGuard(app)
	registerPersonalMailboxCleanup(app)

	// Personal automation rules need to know which users an arriving message
	// belongs to; mail_messages has no direct user FK so the generic
	// owner-detection can't resolve it without this.
	registerAutomationResolver()
	registerAutomationActions()

	audit.RegisterCollection(app, "mail_messages", &audit.CollectionConfig{
		ExtractLabel: audit.LabelFromField("subject"),
	})

	audit.RegisterCollection(app, "mail_thread_state", &audit.CollectionConfig{
		ExtractLabel: audit.LabelFromField("folder"),
	})

	// Single-org: the provider is deployment-wide (system_settings), so every
	// webhook secret resolves to the same adapter. We still look the secret up
	// to reject unknown ones — an unrecognized secret gets a Noop provider so a
	// forged webhook can't reach a live adapter.
	resolveWebhookProvider := func(secret string) Provider {
		records, err := app.FindRecordsByFilter(
			"mail_domains",
			"webhook_secret = {:secret}",
			"",
			1,
			0,
			map[string]any{"secret": secret},
		)
		if err != nil || len(records) == 0 {
			return &NoopProvider{}
		}
		return newProviderFromSystem(app)
	}

	// A settings change to the mail app may toggle provider or inbound mode —
	// reconcile the IMAP fetcher and, when the provider is SMTP, the
	// maildomains registrar. (The former per-org settings cache is gone;
	// provider config is deployment-wide in system_settings.)
	reconcileOnMailSettings := func(e *core.RecordEvent) error {
		if e.Record.GetString("app") == "mail" {
			if m := imapManagerFor(app); m != nil {
				m.onSettingsChanged()
			}
			reconcileMailDomainsRegistrar(app)
		}
		return e.Next()
	}

	// Every non-guest user gets one personal inbox and one email name.
	registerIdentityHooks(app)
	registerRuleAddressHooks(app)
	registerIdentityEditHooks(app)
	registerUsernameFollowHook(app)
	registerGroupMembershipListener()

	// Clean up orphaned personal mailboxes when a user is deleted.
	app.OnRecordAfterDeleteSuccess("users").BindFunc(func(e *core.RecordEvent) error {
		handleUserDeleted(app, e.Record)
		return e.Next()
	})

	// mail_domains carries state only the server may author: the provider's
	// account-scoped domain id and every derived verification flag. See
	// mail_domains_guard.go for why the collection's admin-or-owner API rules
	// do not cover this.
	registerMailDomainWriteGuard(app)
	// A deleted domain is released at the provider; see mail_domains_removal.go.
	registerMailDomainRemovalHook(app)

	// Auto-generate webhook_secret for new domains
	app.OnRecordCreate("mail_domains").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("webhook_secret") == "" {
			secret, err := randomHex(16)
			if err != nil {
				return fmt.Errorf("failed to generate webhook secret: %w", err)
			}
			e.Record.Set("webhook_secret", secret)
		}
		return e.Next()
	})

	app.OnRecordAfterCreateSuccess("settings").BindFunc(reconcileOnMailSettings)
	app.OnRecordAfterUpdateSuccess("settings").BindFunc(reconcileOnMailSettings)
	app.OnRecordAfterDeleteSuccess("settings").BindFunc(reconcileOnMailSettings)

	// The mail provider + IMAP config are SYSTEM-WIDE (system_settings), so a
	// system-settings change to a mail.* key may toggle the IMAP fetcher on/off
	// and may switch the provider to or from SMTP. Reconcile on those changes
	// too (filtered so sentry.*/vapid.* edits don't churn either one).
	reconcileOnSystemMail := func(e *core.RecordEvent) error {
		if strings.HasPrefix(e.Record.GetString("key"), "mail.") {
			if m := imapManagerFor(app); m != nil {
				m.onSettingsChanged()
			}
			reconcileMailDomainsRegistrar(app)
		}
		return e.Next()
	}
	app.OnRecordAfterCreateSuccess("system_settings").BindFunc(reconcileOnSystemMail)
	app.OnRecordAfterUpdateSuccess("system_settings").BindFunc(reconcileOnSystemMail)

	// FTS sync hooks for mail_threads
	app.OnRecordAfterCreateSuccess("mail_threads").BindFunc(func(e *core.RecordEvent) error {
		syncThreadToFTS(app, e.Record, "create")
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("mail_threads").BindFunc(func(e *core.RecordEvent) error {
		syncThreadToFTS(app, e.Record, "update")
		return e.Next()
	})
	app.OnRecordAfterDeleteSuccess("mail_threads").BindFunc(func(e *core.RecordEvent) error {
		syncThreadToFTS(app, e.Record, "delete")
		return e.Next()
	})

	// FTS sync hooks for mail_messages
	// On create: skip if storeMessage() already indexed inline (full body + attachments).
	// Otherwise load HTML + attachments from storage for a complete index.
	app.OnRecordAfterCreateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		if _, ok := recentlyIndexed.LoadAndDelete(appstate.Scoped(app, e.Record.Id)); ok {
			return e.Next()
		}
		indexMessageRecordFromStorage(app, e.Record)
		return e.Next()
	})
	// On update: re-index from storage (e.g. draft edits via
	// updateDraftRecord). The recentlyIndexed sentinel lets follow-up
	// saves that don't change indexed content (cid_map after inbound)
	// skip a duplicate reindex.
	app.OnRecordAfterUpdateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		if _, ok := recentlyIndexed.LoadAndDelete(appstate.Scoped(app, e.Record.Id)); ok {
			return e.Next()
		}
		indexMessageRecordFromStorage(app, e.Record)
		return e.Next()
	})
	app.OnRecordAfterDeleteSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		deleteMessageFromFTS(app, e.Record.Id)
		return e.Next()
	})

	// IMAP IDLE notifications: notify when messages are created or thread state changes
	app.OnRecordAfterCreateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		threadID := e.Record.GetString("thread")
		thread, err := app.FindRecordById("mail_threads", threadID)
		if err == nil {
			idleNotifier(app).Notify(thread.GetString("mailbox"))
		}
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("mail_thread_state").BindFunc(func(e *core.RecordEvent) error {
		threadID := e.Record.GetString("thread")
		thread, err := app.FindRecordById("mail_threads", threadID)
		if err == nil {
			idleNotifier(app).Notify(thread.GetString("mailbox"))
		}
		return e.Next()
	})

	// Buffer received messages for batched notification delivery
	app.OnRecordAfterCreateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		msg := e.Record
		jobs.Run("mail notification buffer", func(context.Context) {
			bufferMailNotification(app, msg)
		})
		return e.Next()
	})

	// Remember who each user has sent mail to, for the "has sent to" sender fact.
	app.OnRecordAfterCreateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		if err := recordCorrespondents(e.App, e.Record); err != nil {
			notifyLog.Warn("recording correspondents failed", "messageID", e.Record.Id, "err", err)
		}
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		if err := recordCorrespondentsOnUpdate(e.App, e.Record); err != nil {
			notifyLog.Warn("recording correspondents failed", "messageID", e.Record.Id, "err", err)
		}
		return e.Next()
	})

	// Generate thumbnails for any supported attachments (PDF, Office docs, HEIC).
	// AfterUpdate fires from our own Save below, so the hook short-circuits when
	// the attachments list hasn't changed since the last time we ran.
	app.OnRecordAfterCreateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		startAttachmentThumbnails(jobs, app, e.Record)
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("mail_messages").BindFunc(func(e *core.RecordEvent) error {
		if !attachmentsChanged(e.Record) {
			return e.Next()
		}
		startAttachmentThumbnails(jobs, app, e.Record)
		return e.Next()
	})

	registerGroupAddressHooks(app)
	registerAddressHooks(app)
	registerClientSetupRoutes(app)
	registerThreadMarkerHooks(app)
	registerThreadStateSyncHooks(app)
	registerMessageUIDHook(app)
	registerThreadOwnedFieldsGuard(app)
	registerFolderCountHooks(app)
	registerMemberBackfillHooks(app)
	registerMemberAccessCleanup(app)

	audit.RegisterCollection(app, "mail_addresses", &audit.CollectionConfig{
		ExtractLabel: audit.LabelFromField("local_part"),
	})
	audit.RegisterCollection(app, "mail_mailbox_aliases", &audit.CollectionConfig{
		ExtractLabel: audit.LabelFromField("address"),
	})

	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		if err := backfillAddressViewCounts(app); err != nil {
			folderCountsLog.Error("could not fill the address view counts", "error", err)
		}

		// Send endpoint (requires auth; the provider comes from the
		// deployment-wide system settings, newProviderFromSystem)
		e.Router.POST("/api/mail/send", func(re *core.RequestEvent) error {
			return handleSend(app, re)
		}).BindFunc(requireAuth)

		// Add-domain endpoint: enrolls with the provider, then creates the row
		// (requires auth; handler checks org admin/owner).
		e.Router.POST("/api/mail/domains", handleAddDomain(app)).BindFunc(requireAuth)

		// Domain verification endpoint (requires auth; handler checks org admin/owner)
		e.Router.POST("/api/mail/domains/{id}/verify", func(re *core.RequestEvent) error {
			return handleVerifyDomain(app, re)
		}).BindFunc(requireAuth)

		jobs.Run("mail domain reverify", func(ctx context.Context) {
			startDomainReverifyLoop(ctx, app)
		})

		// IMAP fetcher manager — runs one deployment-wide polling worker when
		// the self-hosted SMTP provider is in "imap" inbound mode. Reconciles
		// on every mail settings record change through imapManagerFor.
		imapFetcherShutdown := startIMAPFetchers(app, jobs)
		app.OnTerminate().BindFunc(func(te *core.TerminateEvent) error {
			imapFetcherShutdown()
			return te.Next()
		})

		// Install the maildomains registrar matching the configured provider
		// at boot; reconcileOnMailSettings / reconcileOnSystemMail keep it
		// current afterward. Runs for both smtp and Postmark (see
		// reconcileMailDomainsRegistrar) so a deployment that boots straight
		// into Postmark does not rely solely on core's own wireMailDomains,
		// which only runs once and cannot react to a later provider switch.
		// A no-op when a delegating registrar already claimed the seam.
		reconcileMailDomainsRegistrar(app)

		// Repair identities and rule addresses that a crash or an older
		// release left out of step. Boot only adopts inboxes that exist: a
		// user with no inbox may be a leaver offboarded before identities
		// existed, whose anonymized row still has a non-guest role.
		if err := ensureIdentities(app, adoptInboxOnly); err != nil {
			addressLog.Error("boot: could not ensure mail identities", "error", err)
		}
		if err := reconcileRuleAddresses(app, ruleScope{}); err != nil {
			addressLog.Error("boot: rule address reconcile failed", "error", err)
		}

		// Draft endpoint (requires auth, saves without sending)
		e.Router.POST("/api/mail/draft", func(re *core.RequestEvent) error {
			return handleDraft(app, re)
		}).BindFunc(requireAuth)

		// Search endpoint (requires auth)
		e.Router.GET("/api/mail/search", func(re *core.RequestEvent) error {
			return handleSearch(app, re)
		}).BindFunc(requireAuth)

		// Inbound webhook (unauthenticated, secured via per-domain secret)
		e.Router.POST("/api/mail/inbound/{token}", func(re *core.RequestEvent) error {
			secret := re.Request.PathValue("token")
			if secret == "" || !isValidDomainWebhookSecret(app, secret) {
				return re.UnauthorizedError("Invalid inbound token", nil)
			}
			return handleInbound(app, resolveWebhookProvider(secret), re, secret)
		})

		// Bounce webhook (unauthenticated, secured via per-domain secret)
		e.Router.POST("/api/mail/bounces/{token}", func(re *core.RequestEvent) error {
			secret := re.Request.PathValue("token")
			if secret == "" || !isValidDomainWebhookSecret(app, secret) {
				return re.ForbiddenError("Invalid token", nil)
			}
			return handleBounce(app, resolveWebhookProvider(secret), re, secret)
		})

		// Webhook URLs endpoint (requires auth; handler checks admin/owner
		// since the URLs embed the domain's webhook secret)
		e.Router.GET("/api/mail/domains/{id}/webhook-urls", func(re *core.RequestEvent) error {
			domainID := re.Request.PathValue("id")
			domain, err := app.FindRecordById("mail_domains", domainID)
			if err != nil {
				return re.NotFoundError("Domain not found", nil)
			}
			if err := verifyAdmin(re.Auth); err != nil {
				return re.ForbiddenError("only admins or owners can view webhook URLs", err)
			}
			secret := domain.GetString("webhook_secret")
			baseURL := app.Settings().Meta.AppURL
			return re.JSON(http.StatusOK, api.WebhookURLsResponse{
				Inbound: fmt.Sprintf("%s/api/mail/inbound/%s", baseURL, secret),
				Bounces: fmt.Sprintf("%s/api/mail/bounces/%s", baseURL, secret),
			})
		}).BindFunc(requireAuth)

		// Image proxy (auth via query token, since sandboxed iframes can't send headers)
		e.Router.GET("/api/mail/image-proxy", func(re *core.RequestEvent) error {
			return handleImageProxyRequest(app, re)
		})

		// Mail notification batcher: drains the per-user buffer every 2min
		// and dispatches one batched notification per user.
		jobs.Run("mail notification batcher", func(ctx context.Context) {
			startMailBatcher(ctx, app)
		})

		return e.Next()
	})
}

// registerMailListeners starts the mail protocol servers on OnServe. Own-ports
// only: see the tail of Register for why a process embedded by something else
// that owns its wiring (EmbeddedContext present) must not run these.
//
// This is still the right path under the supervisor that holds the public
// ports, which binds them once and hands them down by name (no
// EmbeddedContext): StartIMAPServer/StartSMTPServer/StartSMTPInboundServer
// each check for an inherited listener under their port's name before
// falling back to binding it themselves, so the process never binds a port
// the supervisor already holds. Each Start binds its server's drain to the
// app's terminate (mailproto runs them all in one handler, before the
// database closes), so the stops they return are not kept here. The
// terminate runs only after core's HTTP drain, so a drain-begin hook stops
// them accepting first.
func registerMailListeners(app *pocketbase.PocketBase) {
	registerDrainHook(app)
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		// In production a failed mail listener is a deploy-breaking
		// misconfiguration (missing/unreadable cert, lost privileged-port
		// capability, port already bound): abort the boot so it's loud rather
		// than coming up healthy on HTTP with mail silently absent. In dev we
		// log and continue, so a missing local cert doesn't block the app.
		failLoud := !app.IsDev()

		// Start IMAP server
		if _, err := StartIMAPServer(app, e.CertManager); err != nil {
			app.Logger().Error("Failed to start IMAP server", "error", err)
			if failLoud {
				return fmt.Errorf("aborting startup: IMAP server failed to start: %w", err)
			}
		}

		// Start SMTP submission server
		if _, smtpErr := StartSMTPServer(app, e.CertManager); smtpErr != nil {
			app.Logger().Error("Failed to start SMTP server", "error", smtpErr)
			if failLoud {
				return fmt.Errorf("aborting startup: SMTP server failed to start: %w", smtpErr)
			}
		}

		// Start inbound SMTP listener (no-op unless MAIL_INBOUND_SMTP_ENABLED=true).
		// This is the public MX target for the self-hosted SMTP provider in
		// "smtp" inbound mode — distinct from the submission server above.
		if _, inboundErr := StartSMTPInboundServer(app, e.CertManager); inboundErr != nil {
			app.Logger().Error("Failed to start inbound SMTP server", "error", inboundErr)
			if failLoud {
				return fmt.Errorf("aborting startup: inbound SMTP server failed to start: %w", inboundErr)
			}
		}

		return e.Next()
	})
}

// systemSetting reads a deployment-wide config value through core's syscfg
// seam, which resolves the system_settings collection on a deployment that
// administers its own mail, and a supervising composition's in-memory config on
// one whose operator does.
//
// It must NOT query the collection directly. Where an operator owns these
// values they are never written to this deployment's database, so a direct
// lookup finds nothing and mail silently falls back to an unconfigured provider
// — the failure mode being a deployment that cannot send and cannot say why.
func systemSetting(app core.App, key string) string {
	return syscfg.Get(app, key)
}

// reconcileMailDomainsRegistrar (re-)installs the maildomains registrar
// matching this deployment's configured provider. Called once at boot and
// again whenever mail/system settings change (the provider can be switched
// between SMTP and Postmark at runtime), mirroring how the IMAP fetcher manager
// reconciles on the same events — see reconcileOnMailSettings /
// reconcileOnSystemMail.
//
// Must handle BOTH branches, not just smtp: SetResolver is last-writer-wins on app's seam
// with no way to "uninstall", so leaving the non-SMTP branch as a no-op
// stranded whatever registrar was already installed (typically core's
// Postmark one from wireMailDomains) when a deployment switched TO SMTP and
// then back away from it — the SMTPRegistrar would keep reporting every
// domain "enrolled" from pure DNS lookups while Postmark had never heard of
// it. This was I1 from the final whole-branch review.
//
// Deliberately NOT called from newProviderFromSystem: that function runs on
// every send/verify/webhook request, and SetResolver has nothing new to do
// between settings changes. A composition that delegates enrollment has
// already claimed the seam with its own registrar before this ever runs;
// SetResolver is a no-op there by design.
//
// The non-SMTP (Postmark) branch constructs its own registrar here — mail
// cannot rely solely on core's wireMailDomains, because wireMailDomains runs
// once at boot and never again, so it alone cannot pick up a provider switch
// made after boot. It uses the same lazy-token-accessor shape as core's
// wireMailDomains (see maildomains.NewPostmarkRegistrar) so the registrar
// installed here is never stale even if system settings load or change after
// this call.
func reconcileMailDomainsRegistrar(app core.App) {
	name := systemSetting(app, "mail.provider")
	if name == "" {
		name = "postmark"
	}
	if name == "smtp" {
		maildomains.SetResolver(app, NewSMTPRegistrar(smtpConfigFromSystem(app)))
		return
	}
	accountToken := func() string { return systemSetting(app, "mail.postmark_account_token") }
	client := postmark.NewClient(systemSetting(app, "mail.postmark_server_token"), accountToken())
	maildomains.SetResolver(app, maildomains.NewPostmarkRegistrar(accountToken, client))
}

// newProviderFromSystem builds the provider from system settings. The provider
// choice and its credentials/SMTP config are deployment-wide infrastructure,
// configured in the /admin Settings console.
func newProviderFromSystem(app core.App) Provider {
	name := systemSetting(app, "mail.provider")
	if name == "" {
		name = "postmark"
	}
	smtpCfg := smtpConfigFromSystem(app)

	return newProviderByName(
		app,
		name,
		postmarkServerToken(app),
		systemSetting(app, "mail.postmark_account_token"),
		smtpCfg,
	)
}

// postmarkServerToken is the token this deployment sends with: the configured
// one, else one core derives from the account token (creating the Postmark
// server on first use). Not configured, or not derivable, reads as "" so the
// provider reports itself unconfigured the same way an empty setting did.
func postmarkServerToken(app core.App) string {
	if configured := systemSetting(app, "mail.postmark_server_token"); configured != "" {
		return configured
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	token, err := maildomains.ServerToken(ctx, app)
	if err != nil {
		return ""
	}
	return token
}

func newProviderByName(app core.App, name, serverToken, accountToken string, smtpCfg SMTPConfig) Provider {
	switch name {
	case "postmark":
		// Return a PostmarkProvider even without a server token: ParseInbound
		// and VerifyWebhookSignature don't need it (Postmark uses URL-based
		// auth on the inbound webhook, not signed payloads), so test/dev
		// scenarios that exercise the inbound flow without real Postmark
		// credentials still work. Callers on the send/verify paths gate on
		// provider.Configured() (false when the token is empty) and reject
		// early, so a missing token surfaces a clear "not configured" error
		// instead of an opaque API failure.
		return NewPostmarkProvider(app, serverToken, accountToken)
	case "smtp":
		return NewSMTPProvider(app, smtpCfg)
	default:
		return &NoopProvider{}
	}
}

// smtpConfigFromSystem reads SMTPConfig from system settings (the deployment-wide
// SMTP/IMAP config). Numeric fields that don't parse are left zero (the
// constructor's applyDefaults handles them).
func smtpConfigFromSystem(app core.App) SMTPConfig {
	port, _ := strconv.Atoi(systemSetting(app, "mail.smtp_imap_port"))
	poll, _ := strconv.Atoi(systemSetting(app, "mail.smtp_imap_poll_interval_seconds"))
	cfg := SMTPConfig{
		PublicHostname:   systemSetting(app, "mail.smtp_public_hostname"),
		InboundMode:      systemSetting(app, "mail.smtp_inbound_mode"),
		IMAPHost:         systemSetting(app, "mail.smtp_imap_host"),
		IMAPPort:         port,
		IMAPUsername:     systemSetting(app, "mail.smtp_imap_username"),
		IMAPPassword:     systemSetting(app, "mail.smtp_imap_password"),
		IMAPUseTLS:       systemSetting(app, "mail.smtp_imap_use_tls") != "false",
		IMAPMailbox:      systemSetting(app, "mail.smtp_imap_mailbox"),
		IMAPPollInterval: time.Duration(poll) * time.Second,
		DKIMSelector:     systemSetting(app, "mail.smtp_dkim_selector"),
	}
	return cfg
}

// indexMessageRecordFromStorage builds FTS body_text from the record's stored
// HTML body and text-based attachments. Used by record hooks when storeMessage()
// wasn't involved or on updates.
func indexMessageRecordFromStorage(app core.App, record *core.Record) {
	bodyText := record.GetString("snippet") // fallback

	html := loadHTMLBody(app, record)
	if html != "" {
		bodyText = stripHTMLToText(html)
	}

	attachmentText := loadTextAttachments(app, record)

	syncMessageToFTS(app, record.Id, &storedMessage{
		Subject:     record.GetString("subject"),
		SenderName:  record.GetString("sender_name"),
		SenderEmail: record.GetString("sender_email"),
		TextBody:    bodyText,
	}, attachmentText)
}

func randomHex(bytes int) (string, error) {
	b := make([]byte, bytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func isValidDomainWebhookSecret(app core.App, secret string) bool {
	records, err := app.FindRecordsByFilter(
		"mail_domains",
		"webhook_secret = {:secret}",
		"",
		1,
		0,
		map[string]any{"secret": secret},
	)
	return err == nil && len(records) > 0
}

// requireAuth is a middleware that ensures the request has a valid auth token.
func requireAuth(re *core.RequestEvent) error {
	if re.Auth == nil {
		return re.UnauthorizedError("Authentication required", nil)
	}
	return re.Next()
}

// mailboxMembersForMessage resolves the mail_mailbox_members rows for the
// mailbox an arriving message belongs to, via thread -> mailbox: one row per
// person (getMailboxMembers), so nobody gets a notification or a personal
// rule run twice. Shared by bufferMailNotification (notification recipients)
// and messageOwnerResolver (automation rule owners) — both need the same "who
// does this message belong to" traversal. Returns nil (not an error) on any
// missing link.
func mailboxMembersForMessage(app core.App, msgRecord *core.Record) []*core.Record {
	threadID := msgRecord.GetString("thread")
	if threadID == "" {
		return nil
	}

	thread, err := app.FindRecordById("mail_threads", threadID)
	if err != nil {
		return nil
	}

	mailboxID := thread.GetString("mailbox")
	if mailboxID == "" {
		return nil
	}

	members, err := getMailboxMembers(app, mailboxID)
	if err != nil || len(members) == 0 {
		return nil
	}
	return members
}

// bufferMailNotification queues a mail notification for batched delivery.
func bufferMailNotification(app core.App, msgRecord *core.Record) {
	// Drafts and sends are rows in the same collection; without this a sender
	// gets a "New mail" push about their own reply.
	if !isReceivedMessage(msgRecord) {
		return
	}

	members := mailboxMembersForMessage(app, msgRecord)
	if len(members) == 0 {
		return
	}

	senderName := msgRecord.GetString("sender_name")
	senderEmail := msgRecord.GetString("sender_email")
	subject := msgRecord.GetString("subject")
	sender := senderName
	if sender == "" {
		sender = senderEmail
	}

	for _, member := range members {
		if userID := member.GetString("user"); userID != "" {
			bufferMailNotificationForUser(app, userID, msgRecord.GetString("thread"), sender, senderEmail, subject)
		}
	}
}
