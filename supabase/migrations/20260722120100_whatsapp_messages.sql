-- WhatsApp / SMS message log, backfilled from the Twilio API (full history).
--
-- Matched to a lead by phone number where possible (lead_id null otherwise). RLS
-- on with no policies (service-role only), like the rest of the schema. Sending
-- is Phase 2 — this table is populated read-only by scripts/backfill-whatsapp.mjs
-- for now. twilio_sid is unique so the backfill can upsert and stay idempotent.

-- Idempotent (see 20260722120000_admin_profiles.sql): guard so `db push` succeeds
-- whether the table already exists (test) or not (live).
create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads (id) on delete set null,
  direction text not null check (direction in ('inbound', 'outbound')),
  channel text not null default 'whatsapp' check (channel in ('whatsapp', 'sms')),
  from_number text,
  to_number text,
  body text,
  twilio_sid text unique,
  status text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.whatsapp_messages is
  'WhatsApp/SMS messages backfilled from the Twilio API. Matched to leads by '
  'E.164 phone (lead_id null where unmatched). Server-only: RLS on, no policies. '
  'Idempotent backfill upserts on the unique twilio_sid.';

alter table public.whatsapp_messages enable row level security;
revoke all on table public.whatsapp_messages from anon, authenticated;

create index if not exists whatsapp_messages_lead_id_idx on public.whatsapp_messages (lead_id);
create index if not exists whatsapp_messages_from_number_idx on public.whatsapp_messages (from_number);
create index if not exists whatsapp_messages_sent_at_idx on public.whatsapp_messages (sent_at desc);
