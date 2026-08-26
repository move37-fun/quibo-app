-- WhatsApp permission state on a lead — the LIVE state, not a capture-time answer.
--
-- WHY THIS EXISTS AS ITS OWN COLUMN. WEB_CONSENT_STATEMENT (config/consent-statements.ts)
-- now names WhatsApp as one of the channels for the service ("phone, text, WhatsApp or
-- email"), so every new web capture agrees to it as part of the required consent. But
-- the send path (lib/whatsapp/opt-in.ts, POST /api/admin/whatsapp/send) still needs a
-- per-lead switch it can flip to false on a future STOP or staff action — a mutable
-- permission state, not a re-derivation of `consent`.
--
-- WHY NULLABLE, AND WHY NO DEFAULT. Three states, and the null one is the point:
--   null  = never asked  (every pre-existing row, and every imported cohort, whose
--           consent wording predates WhatsApp being named)
--   true  = permitted -- every new web capture, on the strength of the statement above
--   false = withdrawn, and the admin send route refuses on it
-- A `not null default false` would convert people who were never asked into people who
-- said no -- a false record in the direction that looks responsible. The imported
-- First-20 cohort must stay `null` in particular: lead_import_batches.consent_statement
-- is NULL with source 'not_captured', so the wording those 28 saw is not recoverable and
-- we cannot honestly claim either answer on their behalf.
--
-- NO SEPARATE TIMESTAMP, deliberately. `true` is set alongside the marketing consent, so
-- `consent_at` already timestamps that moment. A whatsapp_opt_in_at would be that same
-- value copied, one careless update away from disagreeing with it. A future STOP/staff
-- flow that flips this to false will need its own append-only record anyway, not a
-- mutable timestamp column here.
--
-- Idempotent (`if not exists`) like the rest of the schema: this may meet a database where
-- a prior run already added the column, and `db push` must succeed either way.

alter table public.leads
  add column if not exists whatsapp_opt_in boolean;

comment on column public.leads.whatsapp_opt_in is
  'The LIVE permission state for messaging this lead on WhatsApp. NULL = never asked '
  '(pre-existing rows and every imported cohort), true = agreed via WEB_CONSENT_STATEMENT '
  '(every new web capture, which now names WhatsApp as one of the channels for the '
  'service), false = withdrawn -- the one state that must stop a WhatsApp send. Enforced '
  'by lib/whatsapp/opt-in.ts, wired into POST /api/admin/whatsapp/send: an explicit '
  'false refuses the send (403); null/undefined allow. Scoped to WhatsApp: it does '
  'not govern SMS, which the main consent statement already covers.';
