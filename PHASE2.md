# Phase 2 — WhatsApp/SMS replies from the admin dashboard

v1 backfills and **reads** the WhatsApp/SMS history (see
`scripts/backfill-whatsapp.mjs`, `public.whatsapp_messages`, and the read-only
conversation view in `components/admin/ConversationView.tsx`). **Sending is not
built.** This note records the intended design and the constraints so it drops in
cleanly.

## Where it plugs in

`components/admin/ConversationView.tsx` renders the message list and an **inert
composer** at the bottom (marked with a `PHASE 2 SEAM` comment). Phase 2 replaces
that composer with a client component that POSTs to a new server route/action; the
message-list shape stays the same, so nothing above it needs to change.

## How sending will work

- **Direct Twilio call from the app** — a server route (e.g.
  `POST /api/admin/whatsapp/send`) or server action that calls the Twilio API
  using the existing `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` env vars. **Not via
  n8n.** On success, insert the outbound row into `whatsapp_messages` (direction
  `outbound`) so the thread updates immediately; the Twilio status webhook can
  reconcile delivery later.
- Admin-gated exactly like the other `/api/admin/*` routes (role check via
  `getCurrentProfile`).

## Delivery constraints (must be handled before enabling)

1. **24-hour customer-service window (WhatsApp).** Free-form messages only deliver
   within 24h of the customer's last inbound message. The composer must know the
   window state (derivable from the latest inbound `sent_at`).
2. **Outside the window ⇒ approved template required.** Free-form is rejected;
   only a pre-approved WhatsApp template message will send. Template management +
   approval is its own task.
3. **SMS fallback (interim).** When WhatsApp can't deliver (outside window, no
   template yet), fall back to **SMS from the Quibo Twilio number**. Cheaper path
   to "just reach them" while templates are pending.
4. **UK SMS geo-permission.** SMS to UK numbers requires UK geo-permissions to be
   enabled on the Twilio account. Confirm this is on before relying on SMS.

## Not in scope for Phase 2 either (noted for later)

- Inbound webhook to append new inbound messages in real time (today they arrive
  via the backfill re-run).
- Template library / approval workflow.
- Per-agent identity on outbound messages.
