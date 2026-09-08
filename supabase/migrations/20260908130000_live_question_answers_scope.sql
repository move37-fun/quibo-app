-- WHAT AN ANSWER WAS ABOUT — and the defect this closes.
--
-- Rich, v3.3: "For a new upload, retain earlier confirmations but ask about
-- newly added or changed transactions. A previous 'all business' answer must not
-- silently cover new spending."
--
-- Today it does. A second upload that adds lines to an existing merchant group
-- leaves the question_id unchanged, so `answered.has(id)` is true and the old
-- "All for work" covers transactions the customer has never seen. The claim
-- grows and nothing on screen says so.
--
-- So the SCOPE becomes data: a digest of the transaction ids the answer was
-- given about. When it no longer matches the group, the question is FRESH, and
-- the prior answer is offered as a suggestion rather than applied — which is
-- also Rich's "A saved percentage can be suggested where applicable, with its
-- scope clear."
--
-- ⚠️ Deliberately NOT folded into the question_id. Rich asks for the scope to be
-- RETAINED as a record; burying it in an id retains it only implicitly and
-- unreadably, and rule_version needs a column of its own regardless.
--
-- All three columns are NULLABLE and ADDITIVE, which is required rather than
-- polite: this table is append-only via
-- tg_live_question_answers_append_only(), which raises on UPDATE and DELETE, so
-- a backfill is impossible by design.
--
-- ⚠️ NULL MEANS SCOPE-UNKNOWN, AND THEREFORE RE-ASK. Existing rows predate the
-- column. Re-asking is friction; treating an unknown scope as "covers whatever
-- is there now" is the defect. quibo-live has run zero parses, so no real
-- customer has an answer row at all.

alter table public.live_question_answers
  -- sha256 of the group's SORTED transaction ids. Sorted because an unsorted
  -- digest changes whenever the categoriser reorders an unchanged group, which
  -- would re-ask every question on every upload — and look exactly like the
  -- feature working.
  add column if not exists scope_digest text,
  -- Not used for any decision. It exists so support can say "we had 22 lines,
  -- now 24" instead of "the digest changed".
  add column if not exists scope_line_count integer,
  -- Rich's ruleVersion, e.g. '3.3'. What lets a later rule change be reasoned
  -- about rather than guessed at.
  add column if not exists rule_version text;

comment on column public.live_question_answers.scope_digest is
  'sha256 of the sorted transaction ids this answer was given about. NULL means scope unknown, which re-asks. Never used to widen an answer.';
comment on column public.live_question_answers.scope_line_count is
  'How many lines the group held when answered. Diagnostic only.';
comment on column public.live_question_answers.rule_version is
  'The expense-form rule version in force when the answer was given.';
