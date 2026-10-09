-- Preserve the exact protocol and policy used for each AI result. Historic rows
-- remain null: a version cannot be reconstructed reliably after the fact.
alter table public.parsed_statements
  add column prompt_sha256 text,
  add column schema_sha256 text,
  add column rule_version text;

alter table public.parsed_cis_statements
  add column prompt_sha256 text,
  add column schema_sha256 text,
  add column rule_version text;

alter table public.categorize_proposals
  add column seq bigint generated always as identity,
  add column prompt_sha256 text,
  add column schema_sha256 text,
  add column rule_version text,
  add column source_proposal_id uuid references public.categorize_proposals(id),
  add column model_proposal_id uuid references public.categorize_proposals(id),
  add column review_error_type text,
  add column review_note text;

create index categorize_proposals_latest_review_idx
  on public.categorize_proposals (batch_id, merchant_key, proposed_at desc, seq desc);

-- A verified field is an annotation, never an edit to the parsed statement.
-- The original parsed row remains append-only and is still the source used by
-- the customer flow. No FK to leads: evidence must not be silently erased when
-- a lead is deleted; explicit erasure policy covers this table. Updates are
-- blocked, but privacy erasure may explicitly delete these rows.
create table public.ai_review_labels (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  source_kind text not null check (source_kind in ('bank_parse', 'card_parse', 'cis_parse', 'merchant_category')),
  source_row_id uuid not null,
  field_path text not null,
  original_value jsonb,
  correct_value jsonb,
  model text,
  prompt_sha256 text,
  schema_sha256 text,
  rule_version text,
  error_type text not null check (error_type in ('confirmed', 'transcription', 'omission', 'direction', 'date', 'wrong_category', 'private_spend', 'merchant_identity', 'other')),
  review_note text not null,
  evidence_locator text,
  reviewed_by text not null,
  reviewed_at timestamptz not null default now(),
  seq bigint generated always as identity
);

create index ai_review_labels_source_idx
  on public.ai_review_labels (source_kind, source_row_id, field_path, reviewed_at desc, seq desc);
create index ai_review_labels_lead_idx on public.ai_review_labels (lead_id);

alter table public.ai_review_labels enable row level security;
revoke all on public.ai_review_labels from anon, authenticated;

create function public.tg_ai_review_labels_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'ai_review_labels is append-only (attempted %)', tg_op;
end;
$$;

create trigger ai_review_labels_append_only
  before update on public.ai_review_labels
  for each statement execute function public.tg_ai_review_labels_append_only();

revoke all on function public.tg_ai_review_labels_append_only() from public, anon, authenticated;
