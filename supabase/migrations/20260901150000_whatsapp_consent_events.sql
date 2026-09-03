-- Append-only history of every change to a lead's WhatsApp permission.
--
-- WHY THIS EXISTS AS ITS OWN TABLE. 20260825140000_lead_whatsapp_opt_in.sql added
-- leads.whatsapp_opt_in as the LIVE state and said so explicitly: "A future STOP/staff
-- flow that flips this to false will need its own append-only record anyway, not a
-- mutable timestamp column here." This is that record. leads.whatsapp_opt_in remains the
-- state the send guard reads; this table is how the change is reconstructable afterwards.
-- Last-write-wins on a consent value cannot answer "when did they withdraw, and how" --
-- which is the question a complaint actually asks.
--
-- IT IS ALSO THE SUPPRESSION RECORD, and that is a second job worth naming. A STOP can
-- arrive from a number with NO lead row (someone we never captured, or whose row was
-- since removed). There is nowhere on `leads` to record that, so lib/whatsapp/opt-in-lookup.ts
-- consults this table by number as well: a stop here with no newer start refuses the send.
--
-- WHY IT MUST SURVIVE AN ERASURE. Deleting these rows with the lead would forget that the
-- person said STOP, so the next import would message them again -- the erasure itself
-- would cause the breach it was meant to honour. Declared `retain` in
-- lib/privacy/erasure-map.ts under Art. 17(3)(b), the same reasoning as admin_audit_log.
-- It holds a phone number and no other identity data: the minimum needed to keep
-- honouring the refusal.
--
-- APPEND-ONLY BY CONVENTION, not by trigger -- consistent with admin_audit_log, which is
-- the other table in this schema nothing is allowed to rewrite. All access is
-- service-role (RLS on, no policies), so the convention has one enforcement point: code
-- review of the two writers (lib/whatsapp/apply-opt-out.ts and the admin route).

create table if not exists public.whatsapp_consent_events (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  -- No FK, denormalised: same reasoning as admin_audit_log. A consent record that
  -- cascades away with the lead is not a record. NULL when the number matched no lead.
  lead_id        uuid,
  -- The normalised E.164 the change concerns. NOT NULL because it is the only key that
  -- works for an unmatched number, and the suppression lookup reads it.
  contact_e164   text not null,
  -- Three-state on both sides, mirroring leads.whatsapp_opt_in: null = never asked,
  -- true = agreed, false = withdrawn. previous_state makes a no-op distinguishable from
  -- a real change without joining to anything.
  previous_state boolean,
  new_state      boolean,
  source         text not null
    check (source in ('inbound_stop', 'inbound_start', 'admin')),
  -- Who did it, when it was a person on our side. NULL for a customer-initiated change:
  -- the customer is identified by contact_e164, not by an actor row.
  actor_email    text,
  -- The inbound message that caused it. NULL for an admin change.
  message_sid    text
);

comment on table public.whatsapp_consent_events is
  'Append-only history of changes to a lead''s WhatsApp permission, and the suppression '
  'record for numbers with no lead row. leads.whatsapp_opt_in stays the live state the '
  'send guard reads; this is how a change is reconstructable afterwards. RETAINED on '
  'erasure (lib/privacy/erasure-map.ts): deleting it would forget that someone said STOP '
  'and the next import would message them again.';

-- Twilio retries the webhook on any non-2xx, so the SAME inbound message can arrive more
-- than once. Without this each retry appends another identical event and the history
-- stops being a history. PARTIAL because an admin change has no message_sid, and several
-- of those legitimately coexist -- a plain unique index would allow only one ever.
create unique index if not exists whatsapp_consent_events_message_sid_key
  on public.whatsapp_consent_events (message_sid)
  where message_sid is not null;

-- The suppression lookup: newest event for one number. Also serves the lead-detail read.
create index if not exists whatsapp_consent_events_contact_created_idx
  on public.whatsapp_consent_events (contact_e164, created_at desc);

create index if not exists whatsapp_consent_events_lead_id_created_idx
  on public.whatsapp_consent_events (lead_id, created_at desc);

alter table public.whatsapp_consent_events enable row level security;

-- Same hardening as the rest of the schema: there is no anon Supabase client in this
-- codebase, so those grants are pure surplus attack surface. Service-role only.
revoke all on public.whatsapp_consent_events from anon, authenticated;
