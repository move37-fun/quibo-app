-- supabase/migrations/20260819120000_return_authorisations_box24_1.sql
-- Snapshot box 24.1 — the 100% first-year allowance on a new, unused
-- zero-emission car — alongside the other authorised figures.
--
-- Aaron, 2026-08-18: "box 24.1 for the 100% zero-emission car allowance; box 25
-- for the normal writing-down allowances on cars. So please change the current
-- build."
--
-- WHY A SECOND COLUMN RATHER THAN FOLDING IT INTO box25. They are different
-- boxes on the page. Before this, a zero-emission car's whole cost went into box
-- 25, which is the misdeclaration his ruling corrects — and it reconciled against
-- every other figure, because box 28 subtracts both either way. Storing one total
-- would keep that defect alive in the snapshot even once the calculation is fixed.
--
-- WHY IT CANNOT BE RE-DERIVED ON READ, exactly as for box25: the prepared-return
-- route builds a dashboard case's PDF from this snapshot so the money is not
-- client-supplied and cannot drift from what the customer authorised. Without the
-- column, an authorisation carrying a 100% allowance would print a box 28 reduced
-- by relief the form does not show — and, worse, would silently DROP the largest
-- single deduction this product can produce.
--
-- NULLABLE, and null is not zero: null means this authorisation predates the
-- column, or carried no qualifying car, and both mean box 24.1 stays EMPTY on the
-- form. A 0 would assert a nil allowance nobody made.

alter table public.return_authorisations
  add column if not exists box24_1 integer;

comment on column public.return_authorisations.box24_1 is
  'SA103S box 24.1 — the 100% first-year allowance on a new and unused zero-emission car, whole pounds. Null means no qualifying car, and the box stays empty. Separate from box25 (writing-down allowances) because they are different boxes on the form; both feed box 28 = box 21 − (boxes 22 to 25.2), so it must be snapshotted rather than re-derived.';
