-- Revocation for tokenised upload links.
--
-- Ships WITH the TTL extension from 14 to 90 days, and is the reason that
-- extension is defensible: nothing dedupes unspent tokens, so without an
-- off-switch every link ever minted stays live for its whole TTL, including
-- one forwarded to a third party in a WhatsApp thread.
--
-- Nullable. NULL means "not revoked" -- the resting state for every existing
-- row, so no backfill is required.
alter table public.cis_documents
  add column if not exists revoked_at timestamptz;

comment on column public.cis_documents.revoked_at is
  'When this upload link was revoked by staff. NULL means live. resolveToken '
  'reports a revoked token as expired, so the customer sees the same friendly '
  'panel and cannot distinguish revocation from lapse.';

-- Partial: only revoked rows are ever filtered on, and they are the rare case.
create index if not exists cis_documents_revoked_at_idx
  on public.cis_documents (revoked_at)
  where revoked_at is not null;
