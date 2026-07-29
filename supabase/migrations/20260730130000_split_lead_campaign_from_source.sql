-- Split campaign provenance out of leads.source.
--
-- THE PROBLEM
--
-- `leads.source` was documented from day one (20260622120000_create_leads.sql) as the
-- "originating calculator slug, e.g. plumber-tax-calculator", and the web capture path
-- honours that (components/Calculator.tsx writes trade.slug). The cohort importer did
-- not: it wrote the CAMPAIGN NAME into the same column, so every row in production holds
-- 'Quibo_UK_First20_Leads' in a column whose own COMMENT claims it holds a calculator
-- slug. Two writers, two incompatible meanings, one column — so neither a query nor the
-- comment could be trusted, and lib/leads/cohort-import.ts had a comment *documenting*
-- the conflation rather than fixing it.
--
-- THE SPLIT
--
--   source   — the originating JOURNEY. A calculator slug for a web capture, or
--              'meta_lead_ads' for an imported cohort (the subbie never saw a
--              calculator, so there is no slug to record — but the channel is a true
--              answer to "where did this come from", and it keeps the column NOT NULL).
--              'meta_lead_ads' deliberately matches the lead_import_batches.platform
--              vocabulary rather than inventing a second spelling for one channel.
--   campaign — the campaign name ('Quibo_UK_First20_Leads'). Null for web captures,
--              which have no campaign.
--
-- WHY campaign IS DENORMALISED ONTO THE ROW rather than joined via import_batch_id
--
-- The cohort-level facts (campaign_id, campaign_name, cohort, form_id, form_name) are
-- already on lead_import_batches, so a per-row campaign IS a duplicate — for rows that
-- have a batch. The rows that matter here do not. scripts/import-lead-cohort.ts scopes
-- its ADOPT path to one cohort so that matching on email cannot hijack an unrelated lead
-- who reused an address; its adopt targets are BY DEFINITION rows with no batch yet, so
-- there is nothing to join to and the discriminator has to live on the row. Weakening
-- that guard to the channel ('source = meta_lead_ads') would let a second Meta cohort
-- adopt the first cohort's rows; dropping it would turn the 28 existing production rows
-- into 28 duplicate inserts on the first import run against live. Same class of reason
-- as admin_audit_log.actor_email being denormalised: the fact has to survive
-- independently of the row it would otherwise join to.
--
-- ORDERING: this migration MUST run after 20260729120000_lead_consent_provenance.sql —
-- the backfill below keys off consent_method, which that migration adds and populates.
--
-- VERSION: authored as 20260730120000, moved to ...130000 because
-- 20260730120000_audit_login_link_vocabulary.sql (merged first, and already recorded in both
-- projects) owns that timestamp. supabase_migrations.schema_migrations.version is the PRIMARY
-- KEY, so a shared version doesn't collide on the DDL — it fails on the history INSERT the CLI
-- runs afterwards, which is what broke Deploy #159/#160. test/migrations.test.ts now fails a
-- duplicate version at CI time instead of at deploy time.

-- Nullable, and deliberately WITHOUT a default. Two reasons: a web capture genuinely has
-- no campaign (null is the honest value, not a placeholder), and a defaultless nullable
-- add keeps the currently-live worker — which does not name this column in its insert —
-- writing successfully across the deploy gap. Same reasoning the consent-provenance
-- migration spells out for consent_method's default.
alter table public.leads
  add column if not exists campaign text;

-- One-time move of the campaign name out of source. Keyed off consent_method rather than
-- re-hardcoding 'Quibo_UK_First20_Leads': that literal already appears once, in the
-- earlier migration's one-time classification heuristic, and baking one cohort's name
-- into a second place is how a "standing convention" gets re-established by accident.
-- Both statements are idempotent and re-runnable.
update public.leads
   set campaign = source
 where consent_method = 'meta_lead_form'
   and campaign is null;

-- Only now is it safe to overwrite source — the campaign name has been preserved above.
update public.leads
   set source = 'meta_lead_ads'
 where consent_method = 'meta_lead_form'
   and source <> 'meta_lead_ads';

-- Cohort is a reporting axis ("how did the First-20 batch convert"), so index it the same
-- way leads_product_idx covers the trade axis.
create index if not exists leads_campaign_idx on public.leads (campaign);

-- Replace the comment that was a false statement for every production row.
comment on column public.leads.source is
  'Originating journey: the calculator slug for a web capture (e.g. plumber-tax-calculator), '
  'or ''meta_lead_ads'' for an imported cohort, which never saw a calculator. NOT the '
  'campaign — that is leads.campaign.';

comment on column public.leads.campaign is
  'Campaign name for an imported cohort (e.g. Quibo_UK_First20_Leads), denormalised onto the '
  'row so scripts/import-lead-cohort.ts can scope its adopt path to one cohort even for rows '
  'that have no import_batch_id yet. Null for web captures, which have no campaign. The '
  'authoritative cohort-level record is still lead_import_batches.';
