package mail

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"tinycld.org/core/automation"
)

// registerAutomationResolver installs mail's OwnerResolver and TriggerFilter
// for the "mail:message-received" and "mail:message-bounced" triggers,
// registers the "mail:message-classified" trigger (registerClassifiedTrigger),
// and installs the automatic-mail send guards on mail_messages and
// classifications.
//
// mail_messages has no direct user FK — a message belongs to whichever users
// are members of its mailbox — so the generic owner auto-detection in
// automation.ResolveOwners can't find it (OwnerResolver).
//
// The mail_messages create hook fires for every kind of message row, not
// just genuinely received ones: composing a draft and sending outbound mail
// pass through it too. (A bounce or spam complaint is an update of the sent
// row, in delivery_events.go, so it reaches the "mail:message-bounced"
// trigger, not this one.) A trigger filter gates the event at the source so
// drafts and outbound sends never enqueue "message-received" runs, for org-scoped rules as well as
// personal ones (TriggerFilter, unlike OwnerResolver, applies to both).
func registerAutomationResolver() {
	automation.RegisterOwnerResolver("mail:message-received", messageOwnerResolver)
	automation.RegisterTriggerFilter("mail:message-received", messageIsInbound)

	// A bounce is a message YOU sent coming back, so it belongs to the same
	// mailbox members the received-message resolver serves.
	automation.RegisterOwnerResolver("mail:message-bounced", messageOwnerResolver)
	automation.RegisterTriggerFilter("mail:message-bounced", messageDidBounce)

	registerClassifiedTrigger()

	// Core's "Send an email" action can run on a received message too, so it
	// must not answer automatic mail either. It checks guards by the trigger
	// record's collection, so a classified rule needs the guard on
	// classifications as well.
	automation.RegisterSendGuard("mail_messages", "mail.automatic-mail", automaticMailSendGuard)
	automation.RegisterSendGuard("classifications", "mail.automatic-mail", classifiedSendGuard)
}

// deliveryFailureStatuses are the two delivery_status values that mean the
// message did not reach its recipient: a bounce (soft or hard; bounce_class
// tells them apart), and a recipient marking it as spam.
var deliveryFailureStatuses = map[string]bool{
	"bounced":        true,
	"spam_complaint": true,
}

// messageDidBounce is the TriggerFilter for "mail:message-bounced".
//
// The declaration watches delivery_status, so the hook fires on every
// transition of that column — including the ordinary sending → sent path that
// every successful send takes. Without this gate a rule meant for failures
// would run on all outbound mail.
func messageDidBounce(app core.App, record *core.Record) bool {
	if record == nil {
		return false
	}
	return deliveryFailureStatuses[record.GetString("delivery_status")]
}

// messageOwnerResolver maps an arriving mail_messages record to the user ids
// who own it, via the same thread -> mailbox -> mail_mailbox_members path
// bufferMailNotification uses to pick notification recipients
// (mailboxMembersForMessage, register.go). Returns nil (never an error) on
// any absent or malformed data so org-level rules still fire even when a
// personal-rule owner can't be determined.
func messageOwnerResolver(app core.App, record *core.Record) []string {
	if record == nil {
		return nil
	}

	members := mailboxMembersForMessage(app, record)
	if len(members) == 0 {
		return nil
	}

	var owners []string
	for _, member := range members {
		if userID := member.GetString("user"); userID != "" {
			owners = append(owners, userID)
		}
	}
	return owners
}

// outboundOrNonReceivedDeliveryStatuses are the delivery_status values a
// genuinely received message never has: "draft" (compose, endpoints_draft.go),
// "sent"/"bounced" (outbound send outcome, deliveryStatusForResult in
// endpoints_send.go / smtp_session.go — a synchronous send result is never
// left as "sending"), and "spam_complaint" (bounce webhook update,
// endpoints_bounce.go). A message that just arrived over the inbound webhook
// or IMAP sync reads as "sending" (storeMessage's default when unset) or
// "delivered" (APPEND-to-inbox) — anything not in this set counts as
// received. bufferMailNotification gates on the same signal through
// isReceivedMessage (store.go), which also reads sent_by.
var outboundOrNonReceivedDeliveryStatuses = map[string]bool{
	"draft":          true,
	"sent":           true,
	"bounced":        true,
	"spam_complaint": true,
}

// messageIsInbound reports whether record is a genuinely received message —
// the TriggerFilter for "mail:message-received", so drafts, outbound sends,
// and bounce/spam-complaint updates never enqueue a run for this trigger.
func messageIsInbound(app core.App, record *core.Record) bool {
	if record == nil {
		return false
	}
	return !outboundOrNonReceivedDeliveryStatuses[record.GetString("delivery_status")]
}
