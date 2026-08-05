-- Bank feed: carry a provider SESSION handle through the consent round-trip, and stop
-- pretending every connection is TrueLayer's.
--
-- Why now: TrueLayer declined Quibo's application and Plaid is the primary provider
-- (docs/bank-feed-aggregator.md). The two providers finish consent differently:
--
--   TrueLayer  redirects back with ?code=…  → exchange the code. Nothing to remember.
--   Plaid      redirects back with NOTHING of its own → the session is recovered from
--              the link_token minted at /start, so it must be persisted in between.
--
-- Both changes below are pre-go-live housekeeping: BANK_FEED_ENABLED is false, the
-- routes 404 in every environment, and bank_feed_connections is empty in every project.

-- ── The provider session handle ────────────────────────────────────────────────
alter table public.bank_feed_connections
  add column if not exists provider_session_ref text;

comment on column public.bank_feed_connections.provider_session_ref is
  'Short-lived provider session handle minted at /start (Plaid: link_token). NOT a bank credential — it cannot read data on its own and expires with the OAuth state. Null for providers that need no handle (TrueLayer). Never log it.';

-- ── The provider column was lying ──────────────────────────────────────────────
-- It defaulted to 'truelayer' and lib/bank-feed/store.ts never wrote it, so the value
-- was right only by coincidence — and would have silently mislabelled every Plaid
-- connection as TrueLayer, misattributing where a customer's bank data came from.
-- The store now writes it explicitly from the resolved provider's id; dropping the
-- default makes a future omission fail loudly (not-null violation) instead of quietly.
alter table public.bank_feed_connections
  alter column provider drop default;

-- ── Claim the OAuth state, now returning the session handle too ────────────────
-- The guard itself is UNCHANGED: one UPDATE whose WHERE clause is the authoritative
-- single-use + expiry check, so two concurrent callbacks race on `consumed_at is null`
-- and only one wins. Doing this in SQL rather than TypeScript is what makes it
-- race-safe — a read-then-write in the route would let both requests through.
--
-- Only the RETURN TYPE changes (uuid -> one-row table), because the callback needs the
-- session handle at the same moment it claims the state, and a second SELECT would
-- reintroduce the race the function exists to prevent. A return type cannot be altered
-- by `create or replace`, so the old function is dropped first.
drop function if exists public.claim_bank_feed_state(text);

create function public.claim_bank_feed_state(
  p_state text
) returns table (connection_id uuid, provider_session_ref text)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id  uuid;
  v_ref text;
begin
  update public.bank_feed_connections
     set consumed_at = now()
   where state             = p_state
     and consumed_at      is null
     and state_expires_at  > now()
  returning id, bank_feed_connections.provider_session_ref into v_id, v_ref;

  -- 0 rows updated => not found / already consumed / expired. Static message only —
  -- never interpolate p_state into the error (it would land in logs).
  if v_id is null then
    raise exception 'bank_feed_invalid_state' using errcode = 'P0001';
  end if;

  connection_id       := v_id;
  provider_session_ref := v_ref;
  return next;
end;
$$;

-- Server-role only: strip the default PUBLIC execute grant, then grant execute back to
-- the service role explicitly (revoking from PUBLIC can also drop the service role's
-- implicit grant, so the explicit grant is required, not redundant). Re-applied here
-- because the drop above took the old function's grants with it.
revoke all on function public.claim_bank_feed_state(text) from public;
grant execute on function public.claim_bank_feed_state(text) to service_role;

comment on table public.bank_feed_connections is
  'Open Banking connection sessions (Plaid primary, TrueLayer fallback). Server-only: written via the service role; RLS on with no policies blocks client access. Deliberately stores NO access/refresh token — Quibo does a single attended pull, tears the connection down at the provider, and discards the credential.';
