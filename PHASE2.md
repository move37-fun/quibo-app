# Phase 2 — WhatsApp/SMS replies from the admin dashboard

## Status: sending is built ✅

The admin inbox both **reads** the WhatsApp/SMS history (backfilled by
`scripts/backfill-whatsapp.mjs` into `public.whatsapp_messages`) **and sends
real replies** via Twilio. This shipped as described in the original plan below —
this note now tracks what's live vs. what's still pending.

### What's live

- **Composer** — `components/admin/ChatThread.tsx` renders the message list plus a
  live composer with a WhatsApp/SMS **channel toggle** and an inline send-confirm.
  (The old read-only `ConversationView` with an inert "PHASE 2 SEAM" composer is
  gone.) Conversation grouping is in `lib/whatsapp/thread.ts` /
  `lib/whatsapp/conversations.ts`.
- **Send route** — `POST /api/admin/whatsapp/send` calls the Twilio REST API via
  fetch (no SDK, Workers-safe — `lib/whatsapp/send.ts`) using
  `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN`. Admin-gated like every `/api/admin/*`
  route (`getCurrentProfile` role check). On success it inserts the outbound row
  (`direction: "outbound"`, with its `channel`) into `whatsapp_messages` so the
  thread updates immediately.
- **24h window guard (WhatsApp only)** — free-form WhatsApp replies are blocked
  outside 24h of the customer's last inbound (`isWindowOpen`); the composer knows
  the window state and disables accordingly. **SMS has no such window** — the route
  skips the guard for `channel === "sms"`.
- **SMS channel** — `sendSmsMessage` sends from `TWILIO_SMS_FROM` (bare `+E164`).
  Gated by `isSmsConfigured()` so the SMS toggle only appears once that sender is
  set. This is the "just reach them" path when WhatsApp's window has closed and no
  template exists yet.

## Delivery constraints (still apply)

1. **UK SMS geo-permission (ops, outside the repo).** SMS to UK numbers requires UK
   geo-permissions enabled on the Twilio account. Setting `TWILIO_SMS_FROM` lights
   up the UI, but messages won't actually deliver until this is on. Confirm before
   relying on SMS.
2. **Outside the WhatsApp window ⇒ approved template required — NOT built.** A
   free-form WhatsApp reply outside 24h is rejected by Twilio; only a pre-approved
   template will send. The route returns a 409 explaining this; the composer points
   the user at SMS instead. Template management + approval is its own task (below).

## Still not built (future work)

- **Approved WhatsApp templates** + the template library / approval workflow, for
  out-of-window WhatsApp replies.
- **Inbound webhook** to append new inbound messages in real time (today they
  arrive via a backfill re-run).
- ~~**Per-agent identity** on outbound messages.~~ **Done** — every send now writes a
  `message_sent` row to `admin_audit_log` naming the acting admin (`whatsapp_messages`
  itself still has no author column; the audit trail is the attribution). The window
  refusal and a Twilio rejection are recorded too, and the "sent but the message row
  didn't persist" branch is recorded with the recipient, since nothing else records it.
- **Delivery-status reconciliation** — the outbound row is stored with Twilio's
  initial `status`; a Twilio status webhook to reconcile final delivery isn't wired.
