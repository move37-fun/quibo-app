-- Event tracking for the CIS calculators. Two event types today:
--   calc_done      — a refund range was shown on Screen 2 (anonymous; lead_id null)
--   lead_captured  — the Screen 3 capture form was submitted (lead_id populated)
-- Written server-side via the Supabase service-role key (see lib/events/store.ts +
-- app/api/events/route.ts), which bypasses RLS. RLS is enabled with NO policies so
-- anon/authenticated clients cannot read or write — server-only by design, like `leads`.

create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  session_id  text not null,                                         -- anonymous browser session id
  lead_id     uuid references public.leads (id) on delete set null,  -- null until/unless the lead is known
  type        text not null,                                         -- 'calc_done' | 'lead_captured'
  payload     jsonb                                                  -- event-specific data
);

alter table public.events enable row level security;

create index if not exists events_type_idx       on public.events (type);
create index if not exists events_session_id_idx on public.events (session_id);
create index if not exists events_created_at_idx on public.events (created_at desc);

comment on table public.events is 'CIS calculator analytics events. Server-only: written via the service role; RLS on with no policies blocks client access.';
comment on column public.events.session_id is 'Anonymous browser session id (cookie qb_sid); joins anonymous calc_done events to a later lead.';
comment on column public.events.lead_id is 'FK to leads.id; null for anonymous events (e.g. calc_done before capture). ON DELETE SET NULL so deleting a lead never drops its analytics history.';
comment on column public.events.type is 'Event type, e.g. calc_done, lead_captured.';
comment on column public.events.payload is 'Event-specific JSON (calc inputs/result, source, etc.).';

-- Stamp the anonymous session onto the lead so anonymous calc_done events join to the
-- lead it became. Additive/backward-compatible: nullable, no default; the currently-live
-- worker (which doesn't yet write this column) keeps inserting fine during the deploy gap
-- — same approach as the consent_at migration.
alter table public.leads
  add column if not exists session_id text;

comment on column public.leads.session_id is 'Anonymous browser session id (cookie qb_sid) at capture time; joins anonymous calc_done events to this lead.';
