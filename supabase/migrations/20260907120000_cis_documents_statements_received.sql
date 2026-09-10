-- CIS statements can now arrive WITHOUT the identity-bearing submission, from the
-- in-calculator step added for Rich's page 4 (6 Apr 2025 - 5 Apr 2026). That splits a
-- meaning `submitted_at` was carrying two of.
--
-- `submitted_at` means: the full submission was claimed - UTR, NI, date of birth and
-- the SA100 page TR 1 identity fields are stored, and the token is spent (single-use).
-- `statements_received_at` means: statement files are in the bucket for this row, and
-- nothing else was collected. The token is NOT spent, so the tokenised link keeps
-- working for both the CIS submission and the repeatable bank-statement door.
--
-- ⚠️ ANY NEW READER ASKING "did this customer send us documents?" MUST CHECK BOTH.
-- Checking only `submitted_at` silently reports a subbie who uploaded twelve monthly
-- statements through the calculator as having sent nothing. Two readers were updated
-- with this migration and are the pattern to copy:
--   * lib/case-status/store.ts   - drives the SUBBIE'S OWN case status
--   * lib/admin/overview.ts      - "leads with a submitted CIS upload"
-- Setting `submitted_at` from a files-only upload instead is NOT the fix: it would
-- claim the token and close the identity door on the customer's own emailed link.
--
-- No function is created or recreated here, so the SECURITY DEFINER grant trap in
-- .claude/rules/migrations.md does not apply to this migration.

alter table public.cis_documents
  add column if not exists statements_received_at timestamptz;

comment on column public.cis_documents.statements_received_at is
  'When statement files first arrived for this row WITHOUT the identity-bearing submission (the in-calculator CIS step). Stamped once, on the first batch. NULL means no files-only upload has happened - it does NOT mean no documents were sent, because a full submission stamps submitted_at instead. Any "have we got their documents?" check must consider BOTH columns.';

comment on table public.cis_documents is
  'Tokenised CIS document uploads (UTR/NI + statement files). One row per upload token, minted at link creation or at web capture. Two ways files arrive: the identity-bearing submission (submitted_at set, token spent) or the in-calculator files-only step (statements_received_at set, token NOT spent). Server-only: written via the service role; RLS on with no policies blocks client access. UTR/NI stored pgcrypto-encrypted (bytea); never log the key, plaintext PII, or file contents.';
