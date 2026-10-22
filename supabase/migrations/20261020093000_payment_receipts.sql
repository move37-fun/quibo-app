-- One durable download capability and one delivery reservation per successful payment.
-- No expiry: the link outlives the short-lived PDF copy. Staff can revoke it independently.
create table public.payment_receipts (
  payment_id uuid primary key references public.payments(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  delivery_status text not null default 'claimed' check (delivery_status in ('claimed', 'accepted', 'uncertain', 'retryable')),
  provider_message_id text,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.payment_receipts enable row level security;
revoke all on public.payment_receipts from public, anon, authenticated;
grant select, insert, update, delete on public.payment_receipts to service_role;
