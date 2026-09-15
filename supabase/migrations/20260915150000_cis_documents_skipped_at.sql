-- A subbie who has no CIS statements to send, and said so.
--
-- Declining leaves no artefact, so before this column a skip was indistinguishable
-- from "has not got there yet": the stepped journey would put them back on the CIS
-- step every time they returned on their link. The rail already has a state for
-- this (`passed_without_sending`), so what was missing was only the fact.
--
-- NULLABLE WITH NO DEFAULT AND NO BACKFILL. NULL means "has not decided", which is
-- the correct reading for every row written before today. Backfilling would assert a
-- decision nobody made.
--
-- ⛔ THIS IS NOT AN ARRIVAL MARKER. `submitted_at` and `statements_received_at` both
-- mean documents are here; this means they never will be. Any "have we got their CIS
-- documents?" reader must keep consulting those two and must NOT consult this one.
alter table public.cis_documents
  add column if not exists cis_skipped_at timestamptz;

comment on column public.cis_documents.cis_skipped_at is
  'When the subbie said they have no CIS statements to send. NULL means undecided, never "no". Not an arrival marker: see submitted_at and statements_received_at.';
