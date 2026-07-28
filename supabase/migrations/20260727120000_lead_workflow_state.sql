-- Lead workflow state for the admin dashboard: a pipeline status, an owner, and
-- an append-only notes timeline.
--
-- Until now `leads` recorded only capture (who, when, which trade) — there was
-- nowhere to record that someone was called, that their docs are chased, that the
-- return was filed, or that the refund landed. That state lived in someone's head
-- or in WhatsApp scrollback.
--
-- Writes happen server-side via the service-role key (see lib/admin/lead-workflow.ts
-- and the /api/admin/leads/[id]* routes), which bypasses RLS. lead_notes has RLS
-- enabled with NO policies so anon/authenticated clients cannot reach it at all —
-- server-only by design, exactly like public.leads and public.payments.
--
-- Idempotent throughout (`if not exists`, plus pg_constraint guards): this may meet
-- a database where a prior run or a manual apply already created these objects, and
-- `db push` must succeed either way.

-- ---------------------------------------------------------------------------
-- leads: pipeline status + owner
-- ---------------------------------------------------------------------------

alter table public.leads
  add column if not exists status text not null default 'new';

-- ON DELETE SET NULL (not CASCADE): removing an admin must never delete leads —
-- it just leaves the lead unassigned.
alter table public.leads
  add column if not exists assigned_to uuid references public.profiles (id) on delete set null;

-- A CHECK on the vocabulary. NB this deliberately differs from payments.status,
-- which is bare text documented only by a comment: a typo'd lead status silently
-- corrupts the pipeline (and any funnel query built on it), and the DB backstop is
-- one line. The app-side source of truth is lib/admin/lead-status.ts — keep the two
-- in lockstep when adding a stage.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'leads_status_check'
  ) then
    alter table public.leads
      add constraint leads_status_check check (status in (
        'new',
        'contacted',
        'docs_requested',
        'docs_received',
        'ready_to_file',
        'filed',
        'refund_received',
        'dead'
      ));
  end if;
end
$$;

-- Status drives the work-queue view; assigned_to is FK-covering (the convention
-- from 20260703080909_add_fk_covering_indexes.sql).
create index if not exists leads_status_idx on public.leads (status);
create index if not exists leads_assigned_to_idx on public.leads (assigned_to);

comment on column public.leads.status is
  'Pipeline stage: new | contacted | docs_requested | docs_received | ready_to_file | filed | refund_received | dead. Mirrored in lib/admin/lead-status.ts; CHECK-constrained here.';
comment on column public.leads.assigned_to is
  'Admin who owns this lead (public.profiles); ON DELETE SET NULL so removing an admin unassigns rather than deletes.';

-- ---------------------------------------------------------------------------
-- lead_notes: the operational timeline
-- ---------------------------------------------------------------------------

create table if not exists public.lead_notes (
  id         uuid primary key default gen_random_uuid(),
  -- ON DELETE CASCADE: a note is meaningless without its lead.
  lead_id    uuid not null references public.leads (id) on delete cascade,
  -- ON DELETE SET NULL: the note survives its author leaving.
  author_id  uuid references public.profiles (id) on delete set null,
  -- 'note' = typed by a human; 'status_change' = appended by the PATCH route so the
  -- timeline answers "who moved this to filed, and when".
  kind       text not null default 'note' check (kind in ('note', 'status_change')),
  body       text not null,
  created_at timestamptz not null default now()
);

alter table public.lead_notes enable row level security;

-- Harden like 20260703080845_revoke_cis_pii_public_grants.sql: there is no anon
-- Supabase client in the codebase, so those grants are pure surplus attack surface.
revoke all on public.lead_notes from anon, authenticated;

-- The only read is "the timeline for one lead, newest first"; author_id is FK-covering.
create index if not exists lead_notes_lead_id_created_at_idx
  on public.lead_notes (lead_id, created_at desc);
create index if not exists lead_notes_author_id_idx on public.lead_notes (author_id);

comment on table public.lead_notes is
  'Append-only per-lead timeline: human notes plus system status-change entries. Server-only: written via the service role; RLS on with no policies blocks client access.';
comment on column public.lead_notes.lead_id is
  'Lead this note belongs to (public.leads); ON DELETE CASCADE — notes do not outlive their lead.';
comment on column public.lead_notes.author_id is
  'Admin who wrote the note, or who triggered the status change (public.profiles); ON DELETE SET NULL so the note survives the author leaving.';
comment on column public.lead_notes.kind is
  'note = typed by an admin; status_change = auto-appended by PATCH /api/admin/leads/[id] recording a from -> to transition.';
comment on column public.lead_notes.body is
  'Note text, or the rendered transition for a status_change entry. No customer PII beyond what an admin types.';
