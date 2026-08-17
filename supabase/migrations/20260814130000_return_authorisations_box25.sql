-- supabase/migrations/20260814130000_return_authorisations_box25.sql
-- Snapshot box 25 alongside the other authorised figures.
--
-- WHY IT CANNOT BE RE-DERIVED ON READ. The prepared-return route builds a
-- dashboard case's PDF from this snapshot precisely so the money is not
-- client-supplied and cannot drift from what the customer authorised. Box 25
-- now feeds box 28 (the form's real sum, box 28 = box 21 − boxes 22 to 25.2),
-- so a snapshot without it would print a box 28 reduced by an allowance the
-- form does not show — a return that does not reconcile against itself.
--
-- NULLABLE, and null is not zero: null means this authorisation predates the
-- column or carried no car, and both mean box 25 stays EMPTY on the form.
-- A 0 would be an assertion of a nil allowance that nobody made.

alter table public.return_authorisations
  add column if not exists box25 integer;

comment on column public.return_authorisations.box25 is
  'SA103S box 25 — capital allowances on a car claimed on actual costs, whole pounds. Null means no car, and the box stays empty. Feeds the form''s box 28 = box 21 − (boxes 22 to 25.2) sum, so it must be snapshotted rather than re-derived.';
