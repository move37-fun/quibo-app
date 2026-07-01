-- Pre-submit declarations for the self-serve claim flow (the "first 20" pilot).
-- Before a subbie submits their return they must explicitly confirm four fixed
-- statements (config/declaration.ts). This table is the evidence, for HMRC / Aaron,
-- that they did so. Writes happen server-side via the Supabase service-role key (see
-- lib/declarations/store.ts + app/api/return-declaration/route.ts), which bypasses
-- RLS. RLS is enabled with NO policies so anon/authenticated clients cannot read or
-- write — the table is server-only by design, exactly like public.leads,
-- public.contact_enquiries, and public.cis_documents.
--
-- It is a flat gate: every statement is always required (no risk-scoring, no branching),
-- so each confirm_* column is `not null` and the app only ever inserts a row when all
-- four are true.

create table if not exists public.return_declarations (
  id                              uuid primary key default gen_random_uuid(),
  -- Captured lead this declaration belongs to; cascade so deleting a lead clears it.
  -- Nullable for now — a return_id FK is added when a returns table lands.
  lead_id                         uuid references public.leads(id) on delete cascade,
  product                         text,           -- trade id (e.g. "plumber"); nullable
  source                          text,           -- originating flow/page; nullable
  -- The four confirmed statements. Always true when a row exists (the app rejects any
  -- partial confirmation before inserting). See config/declaration.ts for the wording.
  confirm_accurate                boolean not null,
  confirm_personally_responsible  boolean not null,
  confirm_checked_income_expenses boolean not null,
  confirm_nothing_omitted         boolean not null,
  -- Which wording was shown (config DECLARATION_VERSION), so records stay attributable.
  declaration_version             text not null,
  -- Evidence timestamp: the moment the declaration was accepted. Server-stamped, NO
  -- default — written explicitly by the app (like public.leads.consent_at), so it
  -- reflects when the user actually confirmed, not the insert time.
  declared_at                     timestamptz not null,
  created_at                      timestamptz not null default now()
);

alter table public.return_declarations enable row level security;

-- Most reporting is by recency (newest declarations first).
create index if not exists return_declarations_created_at_idx
  on public.return_declarations (created_at desc);

comment on table public.return_declarations is
  'Pre-submit return declarations (four confirmed statements). Server-only: written via the service role; RLS on with no policies blocks client access. Evidence that the subbie confirmed before submitting.';
comment on column public.return_declarations.lead_id is
  'Captured lead this declaration belongs to (public.leads); cascade-deleted with the lead. Nullable.';
comment on column public.return_declarations.confirm_accurate is
  'Confirmed: everything on the return is true and accurate to the best of their knowledge.';
comment on column public.return_declarations.confirm_personally_responsible is
  'Confirmed: they are personally responsible for the figures on the return, not Quibo.';
comment on column public.return_declarations.confirm_checked_income_expenses is
  'Confirmed: they have checked and approve all income and expenses claimed.';
comment on column public.return_declarations.confirm_nothing_omitted is
  'Confirmed: nothing else needs to be included on the return.';
comment on column public.return_declarations.declaration_version is
  'Version of the statement wording shown (config/declaration.ts DECLARATION_VERSION).';
comment on column public.return_declarations.declared_at is
  'Exact moment the declaration was accepted, set to the submission time by the app (server-stamped, never client-supplied).';
