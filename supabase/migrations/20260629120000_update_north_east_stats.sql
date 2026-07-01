-- Replace the North East region's two placeholder local stats with real, sourced figures.
-- (Seeded as illustrative placeholders in 20260626120000_add_pseo_content.sql, pending sourcing.)
--
-- source_note is an INTERNAL audit field only: it is never selected into the app
-- (see lib/content/store.ts) and never rendered (absent from RegionContent in
-- lib/content/types.ts). The citations below therefore live HERE, not in the
-- user-facing local_stat_* text. Do not put user-facing copy, or any "TODO" dev
-- marker, in source_note.

update public.regions set
  local_stat_1 = 'Construction accounts for around 44,000 employee jobs in the North East — about 5.3% of all employee jobs in the region.',
  local_stat_2 = 'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
  source_note  = 'local_stat_1: ONS Business Register and Employment Survey (BRES), 2024 — 44,000 construction employee jobs = 5.3% of all employee jobs in the North East; via Nomis North East labour market profile (https://www.nomisweb.co.uk/reports/lmp/lep/1925185556/report.aspx). local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'
where id = 'north-east';
