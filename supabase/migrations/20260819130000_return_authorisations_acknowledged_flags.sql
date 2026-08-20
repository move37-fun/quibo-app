-- supabase/migrations/20260819130000_return_authorisations_acknowledged_flags.sql
-- Record WHICH second-check warnings the customer saw and confirmed.
--
-- Aaron, 2026-08-18, answering what a flag should DO: "If one fires — yes, ask
-- them to double-check and confirm it." That is his option (a) — re-confirm —
-- rather than option (b), halt the return for a human. PR #265 had implemented the
-- stricter behaviour (a flag BLOCKED authorisation outright), so the block becomes
-- a re-confirmation step.
--
-- WHY THE CODES ARE STORED RATHER THAN A BOOLEAN. A re-confirmation is EVIDENCE
-- that a specific warning was put in front of a specific customer and accepted. A
-- bare `reconfirmed = true` would record that they clicked something, not what they
-- were told — and on an append-only table whose whole purpose is to be the record
-- of what the customer authorised, that is the part worth keeping. It also lets the
-- route reject an acknowledgement that names a STALE set of flags, which is what
-- stops a direct POST bypassing the check entirely.
--
-- EMPTY ARRAY vs NULL. Null means no second check ran or nothing fired — the
-- ordinary case, and every row that predates this column. An empty array is not
-- expected and is not written; if one ever appears it means a flag list was
-- acknowledged as empty, which is a bug rather than a state.
--
-- NO CHECK CONSTRAINT on the values, deliberately, and for the same reason
-- admin_audit_log.action carries none: the vocabulary is a TypeScript union that
-- will gain members (a capital-allowance rule is already anticipated), and a
-- constraint drifting behind the code would fail an authorisation a customer has
-- already given rather than merely recording an unexpected label.

alter table public.return_authorisations
  add column if not exists acknowledged_flag_codes text[];

comment on column public.return_authorisations.acknowledged_flag_codes is
  'Second-check flag codes the customer was shown and confirmed at authorisation (SecondCheckCode in lib/recompute/second-check.ts). Null means none fired. Evidence that a specific warning was accepted — never re-derive it, since the thresholds behind the flags can change.';
