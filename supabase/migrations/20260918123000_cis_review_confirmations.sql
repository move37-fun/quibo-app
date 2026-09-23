create table if not exists public.cis_review_confirmations (
  lead_id uuid not null,
  tax_year text not null,
  evidence_version timestamptz not null,
  gross_pence bigint not null check (gross_pence > 0),
  deducted_pence bigint not null check (deducted_pence >= 0 and deducted_pence <= gross_pence),
  materials_pence bigint not null check (materials_pence >= 0),
  claim_materials boolean not null default false,
  confirmed_at timestamptz not null default now(),
  primary key (lead_id, tax_year)
);

alter table public.cis_review_confirmations enable row level security;
revoke all on public.cis_review_confirmations from anon, authenticated;

create index if not exists cis_review_confirmations_lead_idx
  on public.cis_review_confirmations (lead_id, confirmed_at desc);

comment on table public.cis_review_confirmations is
  'Customer confirmation of reconciled CIS draft tax inputs. Service-role only; superseded when evidence_version changes.';
