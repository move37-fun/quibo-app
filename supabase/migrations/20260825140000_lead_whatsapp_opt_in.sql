-- WhatsApp channel opt-in on a lead, captured on the calculator's capture step.
--
-- WHY A SEPARATE RECORD FROM `consent`. WEB_CONSENT_STATEMENT (config/consent-statements.ts)
-- names "phone, text or email" and does not mention WhatsApp at all. That absence is
-- already load-bearing: lib/whatsapp/templates.ts excludes every MARKETING template
-- default-closed and cites this exact gap. So a WhatsApp send has, until now, had no
-- recorded basis of its own — this is that record.
--
-- WHY NULLABLE, AND WHY NO DEFAULT. Three states, and the null one is the point:
--   null  = never asked  (every row that exists today, and every imported cohort)
--   true  = opted in
--   false = declined, and the admin send route refuses on it
-- A `not null default false` would convert 33 people who were never asked into 33 people
-- who said no — a false record in the direction that looks responsible. The imported
-- First-20 cohort must stay `null` in particular: lead_import_batches.consent_statement
-- is NULL with source 'not_captured', so the wording those 28 saw is not recoverable and
-- we cannot honestly claim either answer on their behalf.
--
-- NO SEPARATE TIMESTAMP, deliberately. The opt-in is given in the same form submission as
-- the marketing consent, so `consent_at` already timestamps it. A whatsapp_opt_in_at would
-- be that same value copied, one careless update away from disagreeing with it. If a
-- preference-change flow is ever built it will need its own append-only record anyway,
-- not a mutable column here.
--
-- Idempotent (`if not exists`) like the rest of the schema: this may meet a database where
-- a prior run already added the columns, and `db push` must succeed either way.

alter table public.leads
  add column if not exists whatsapp_opt_in boolean;

alter table public.leads
  add column if not exists whatsapp_opt_in_statement_version text;

comment on column public.leads.whatsapp_opt_in is
  'Whether this person agreed to be messaged on WhatsApp specifically. NULL = never '
  'asked (pre-existing rows and every imported cohort), true = opted in, false = '
  'declined -- the one state that must stop a WhatsApp send. NOT YET ENFORCED: the '
  'guard (lib/whatsapp/opt-in.ts, wired into POST /api/admin/whatsapp/send) lands '
  'later in this same branch; until it does, this column records the answer without '
  'acting on it. Scoped to WhatsApp: it does not govern SMS, which the main consent '
  'statement already covers.';

comment on column public.leads.whatsapp_opt_in_statement_version is
  'Which version of the WhatsApp opt-in wording was shown '
  '(config/consent-statements.ts -> WHATSAPP_OPT_IN_STATEMENT.version). Recorded for a '
  'decline as well as an agreement. Server-determined at /api/leads, never taken from '
  'the request body. Null wherever whatsapp_opt_in is null.';
