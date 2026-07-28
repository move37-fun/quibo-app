-- Bank feed (UK Open Banking via TrueLayer) — connection sessions + pulled transactions.
--
-- Flow: ops mints a single-use expiring link (app/api/bank-feed/link) and sends ONLY that
-- link to the subbie; they land on app/connect/[token], are bounced to TrueLayer to
-- authenticate with their bank, and come back to app/api/bank-feed/callback, which pulls
-- up to TRANSACTION_LOOKBACK_MONTHS of transactions ONCE and stores them here.
--
-- Writes happen server-side via the Supabase service-role key (lib/bank-feed/store.ts),
-- which bypasses RLS. RLS is enabled with NO policies so anon/authenticated clients can
-- neither read nor write — server-only by design, exactly like public.leads,
-- public.cis_documents and public.contact_enquiries.
--
-- ── NO BANK CREDENTIAL IS EVER STORED ───────────────────────────────────────────
-- There is deliberately no access_token / refresh_token column. Quibo performs a SINGLE
-- ATTENDED PULL (see config/bank-feed.ts): reading >90 days of history requires the
-- customer to be present and SCA-authenticated, and afterwards the token has no use. It
-- lives only in the callback's local scope and is discarded. Do not add a token column
-- here — that would create a long-lived bank credential at rest for no functional gain.
--
-- ── TWO DIFFERENT TOKENS, DO NOT CONFLATE ───────────────────────────────────────
--   link_token — the capability in the link sent to the customer. Lives for DAYS
--                (CONNECT_LINK_TTL_HOURS), because a subbie may not click straight away.
--   state      — the OAuth CSRF nonce for ONE consent round-trip. Lives for MINUTES
--                (OAUTH_STATE_TTL_MINUTES) and is minted at /start, not at link-mint
--                time. A long-lived state would leave a replayable callback open for
--                days.

create table if not exists public.bank_feed_connections (
  id                 uuid primary key default gen_random_uuid(),
  -- Ties the connection to a captured lead; cascade so deleting a lead clears its data.
  lead_id            uuid references public.leads(id) on delete cascade,
  -- The tokenised link identifier (the only value that travels to the customer).
  -- Cryptographically random (CSRNG); unique so the index also serves the lookup.
  link_token         text not null unique,
  link_expires_at    timestamptz not null,
  -- OAuth CSRF nonce + its own short expiry. Null until /start mints them.
  state              text unique,
  state_expires_at   timestamptz,
  -- The single-use marker, stamped by claim_bank_feed_state(). Null = not yet consumed.
  consumed_at        timestamptz,
  provider           text not null default 'truelayer',
  -- pending -> connected | failed. Lets the result page and ops see where a case stands.
  status             text not null default 'pending'
                       check (status in ('pending', 'connected', 'failed')),
  account_count      int,
  transaction_count  int,
  -- Short machine code (e.g. 'token_exchange_failed'), never a provider stack trace or
  -- anything derived from the access token.
  error_code         text,
  created_at         timestamptz not null default now()
);

alter table public.bank_feed_connections enable row level security;

create table if not exists public.bank_feed_transactions (
  id                      uuid primary key default gen_random_uuid(),
  connection_id           uuid not null references public.bank_feed_connections(id) on delete cascade,
  -- Provider-scoped account handle. Opaque; not a real account number.
  account_id              text not null,
  provider_transaction_id text not null,
  -- When the bank says the transaction happened (not when we pulled it).
  occurred_at             timestamptz,
  description             text,
  merchant_name           text,
  -- The provider's own category guess. ADVISORY ONLY — Quibo re-categorises against the
  -- HMRC trade-expense taxonomy; never treat this as an allowable-expense decision.
  provider_category       text,
  -- NUMERIC, never float: these figures feed a tax return, where binary-float drift is
  -- not acceptable. SIGNED and in MAJOR units (pounds) — negative is money out. NB this
  -- differs from public.payments, which uses integer minor units per Stripe's convention.
  amount                  numeric(14,2) not null,
  currency                text not null default 'GBP',
  created_at              timestamptz not null default now(),
  -- Idempotency: a re-run of the same pull cannot double-insert a transaction, which
  -- would silently double an expense total.
  unique (connection_id, provider_transaction_id)
);

alter table public.bank_feed_transactions enable row level security;

-- Covering indexes for the FKs (Supabase advisor 0001) — the parent cascade-deletes its
-- children, so these directly speed the ON DELETE path. Names follow idx_<table>_<column>.
create index if not exists idx_bank_feed_connections_lead_id      on public.bank_feed_connections (lead_id);
create index if not exists idx_bank_feed_transactions_connection_id on public.bank_feed_transactions (connection_id);
-- Reporting is by recency.
create index if not exists bank_feed_connections_created_at_idx on public.bank_feed_connections (created_at desc);

comment on table public.bank_feed_connections is 'Open Banking connection sessions (TrueLayer). Server-only: written via the service role; RLS on with no policies blocks client access. Deliberately stores NO access/refresh token — Quibo does a single attended pull and discards the credential.';
comment on column public.bank_feed_connections.link_token is 'Cryptographically random single-use link identifier sent to the customer. Lives for CONNECT_LINK_TTL_HOURS. Never holds PII.';
comment on column public.bank_feed_connections.state is 'OAuth CSRF nonce for ONE consent round-trip, minted at /start. Short-lived (OAUTH_STATE_TTL_MINUTES) — do not reuse link_token for this.';
comment on column public.bank_feed_connections.consumed_at is 'Server-stamped by claim_bank_feed_state(). Non-null = the state is spent; a replayed callback is rejected.';
comment on column public.bank_feed_connections.status is 'pending until the callback completes, then connected or failed.';
comment on column public.bank_feed_connections.error_code is 'Short machine code for a failed pull. Never a provider stack trace, token or PII.';
comment on table public.bank_feed_transactions is 'Transactions pulled once per connection. Server-only (RLS on, no policies). amount is numeric major units, signed.';
comment on column public.bank_feed_transactions.amount is 'Signed amount in MAJOR units (pounds), numeric(14,2) — negative is money out. Never float; these figures feed a tax return. NB public.payments uses integer minor units instead.';
comment on column public.bank_feed_transactions.provider_category is 'The provider''s category guess. Advisory only — Quibo re-categorises against the HMRC taxonomy.';

-- ── Atomically claim the OAuth state ──────────────────────────────────────────
-- The single-WHERE update is the AUTHORITATIVE single-use + expiry guard, mirroring
-- save_cis_documents_pii. Two concurrent callbacks presenting the same state race on
-- `consumed_at is null`, and only one wins (the other updates 0 rows and gets the static
-- error below). Doing this in SQL rather than TypeScript is what makes it race-safe: a
-- read-then-write in the route would let both requests through.
create or replace function public.claim_bank_feed_state(
  p_state text
) returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
begin
  update public.bank_feed_connections
     set consumed_at = now()
   where state             = p_state
     and consumed_at      is null
     and state_expires_at  > now()
  returning id into v_id;

  -- 0 rows updated => not found / already consumed / expired. Static message only —
  -- never interpolate p_state into the error (it would land in logs).
  if v_id is null then
    raise exception 'bank_feed_invalid_state' using errcode = 'P0001';
  end if;

  return v_id;
end;
$$;

-- Server-role only: strip the default PUBLIC execute grant, then grant execute back to
-- the service role explicitly (revoking from PUBLIC can also drop the service role's
-- implicit grant, so the explicit grant is required, not redundant).
revoke all on function public.claim_bank_feed_state(text) from public;
grant execute on function public.claim_bank_feed_state(text) to service_role;
