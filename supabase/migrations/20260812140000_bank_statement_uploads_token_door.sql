-- Bank-statement uploads gained a SECOND ownership proof: a tokenised upload link,
-- alongside the original in-calculator session. Comments only — no schema change is
-- needed, because `session_id` was already nullable.
--
-- Why this migration exists at all: the existing column comment states a rule that has
-- stopped being universally true ("must match the lead's session_id"), and these
-- comments are the schema's own documentation — a reader inspecting the table would
-- otherwise conclude that a NULL session_id is corrupt data rather than the marker of a
-- legitimate second door. Getting that backwards invites someone to "repair" the rows,
-- or to add a NOT NULL constraint that would silently break intake for ~90% of leads.
--
-- The gap this door closes: cohort/Meta-import leads never ran the calculator, so they
-- have no session_id, and lib/bank-statements/store.ts's session check rejected them in
-- the STORE, not merely in the UI. On live at the time of writing that was 28 of 31
-- leads, and the table held zero rows.
--
-- The token lives on cis_documents.upload_token (one link carries both the CIS
-- submission and this one). It is deliberately NOT duplicated onto this table: doing so
-- would copy a live credential into a second place, and the batch is already
-- attributable through lead_id. Which door a row came through is readable from
-- session_id being NULL.

comment on column public.bank_statement_uploads.session_id is
  'qb_sid session id at upload time, when the batch arrived through the in-calculator flow — there it MUST match the lead''s session_id (binding + audit). NULL means the batch arrived through the tokenised upload link instead (app/api/bank-statements/submit-by-token), where the token is the ownership proof and no session exists; NULL is therefore legitimate, not missing data. Never add NOT NULL here.';

comment on table public.bank_statement_uploads is
  'Concierge bank-statement uploads (account/period metadata + statement files). Two ownership proofs, one per entry point: an in-calculator session (session_id set) or a tokenised upload link (session_id NULL). Server-only: written via the service role; RLS on with no policies blocks client access. Files live in the private bank-statements bucket, reached only via signed URLs; never log file contents or paths.';
