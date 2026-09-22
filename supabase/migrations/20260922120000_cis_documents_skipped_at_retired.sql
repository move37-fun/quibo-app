-- Retire `cis_documents.cis_skipped_at`: nothing writes it and nothing reads it.
--
-- The "I have no CIS statements" control went on 21 Sep 2026 (all three drop zones
-- are simply optional now, so declining is pressing send with nothing in a zone),
-- which left the column's only writer, `POST /api/upload/cis-skip`, deleted. Today
-- the rest of the chain goes with it: `CisDocumentStore.recordCisSkip`,
-- `CisDocumentStore.cisSkippedAt`, the sixth count inside `loadCaseArtefacts`, and
-- `JourneyArtifacts.cisSkipped`. Nothing ever consumed the last of those —
-- `hasArtifact` switches on the five station counts and never on the skip — so no
-- gate is lost with it.
--
-- ⛔ THE COLUMN ITSELF IS DELIBERATELY NOT DROPPED. It carries real staging rows,
-- a drop is irreversible, and `develop -> main` migrates quibo-live unattended with
-- no approval gate, so destroying a column on the way past is not a thing to do as
-- a side effect of deleting dead TypeScript. This migration only rewrites the
-- comment, so the next person to read the schema is told the column is retired
-- rather than reading the original comment and wiring a fresh reader to it.
--
-- Dropping it is a separate, deliberate migration whenever the staging rows stop
-- being worth keeping.

comment on column public.cis_documents.cis_skipped_at is
  'RETIRED 22 Sep 2026: no writer and no reader. Recorded a subbie saying they had no CIS statements, from a control that no longer exists; all three upload zones are optional instead. Existing values are historical only. Do NOT add a reader: this was never an arrival marker (see submitted_at and statements_received_at), and nothing new can ever be written here.';
