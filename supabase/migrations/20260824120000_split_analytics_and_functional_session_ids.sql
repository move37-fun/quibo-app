-- Comment-only. Re-describe the two session_id columns after the browser session
-- cookie was split in two (lib/session.ts, 24 Aug 2026).
--
-- No DDL: both columns keep their type, nullability and indexes. What changed is
-- what the VALUES mean, and the old comments now actively mislead — events.session_id
-- said "cookie qb_sid; joins anonymous calc_done events to a later lead", which would
-- send an analyst straight into an over-count, and would suggest the two columns can
-- be joined to each other. They no longer can.

comment on column public.events.session_id is
  'Analytics session id. NOT a visitor id and NOT always joinable: it is qb_asid (a consented analytics cookie) only when the event payload has sessionKnown = true; otherwise it is a one-shot id minted for that single POST and stored nowhere, present only because this column is NOT NULL. Filter on payload->>''sessionKnown'' = ''true'' before joining or counting distinct visitors. NEVER equal to leads.session_id — that is the functional qb_sid cookie, a different value with a different purpose.';

comment on column public.leads.session_id is
  'Functional browser session id (cookie qb_sid) stamped at capture. Strictly necessary: it binds this lead to the browser that captured it so a bank-statement upload can prove ownership (door 1 in lib/bank-statements/store.ts compares against this). NOT an analytics id and NOT joinable to events.session_id, which now holds the separate qb_asid/ephemeral analytics id.';
