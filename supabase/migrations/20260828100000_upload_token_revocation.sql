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

-- No index on revoked_at: every real query filters the OPPOSITE condition
-- (revoked_at IS NULL, in revokeUploadLink's WHERE and save_cis_documents_pii's
-- guard) or reads a single row by upload_token, which the existing unique index
-- on that column already serves. A `where revoked_at is not null` partial index
-- would match no query this codebase issues.
