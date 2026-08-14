-- Split vehicles.kind: car_van becomes car | van.
--
-- WHY THE FUSED VALUE HAD TO GO. 20260813100000 added `kind` for ONE reason —
-- HMRC's mileage rates are 45p/25p for cars and vans but 24p for motorcycles —
-- and for that reason `car_van` is exactly right, because the two share a rate.
--
-- Capital allowances need the opposite cut. Under Aaron's cash basis (7 Aug
-- 2026) a VAN's purchase is an ordinary expense in the year it is paid, while a
-- CAR cannot be expensed at all and earns a capital allowance in box 25
-- instead. A fused value cannot answer that: it would either grant a van an
-- allowance it must never receive, or deny a car one it is entitled to. Both
-- are wrong figures on a return the subbie signs, and both reconcile perfectly
-- against every other box.
--
-- THE BACKFILL, AND WHY IT WAS NEEDED AFTER ALL. The plan behind this migration
-- assumed public.vehicles held 0 rows on both quibo-test and quibo-live, mirroring
-- the check 20260812130100 ran before making vehicle_id NOT NULL from the
-- outset. Re-verified on 2026-08-14: quibo-live was indeed 0 rows, but
-- quibo-test held ONE — label "White Transit", kind `car_van`, created that day
-- by a person exercising the new dashboard flow, with a method lock and 17
-- question answers already hanging off it. `ADD CONSTRAINT` validates existing
-- rows, so adding `check (kind in ('car', 'van', 'motorcycle'))` straight away
-- would have failed against that row, aborted `db push`, and skipped every
-- migration after it.
--
-- So this migration DROPS THE OLD CONSTRAINT before backfilling, and backfills
-- `car_van` -> 'van' before the NEW constraint goes on. Constraint validation
-- runs on every UPDATE, not just at ADD CONSTRAINT time — backfilling while
-- the old `check (kind in ('car_van', 'motorcycle'))` was still active would
-- have rejected 'van' just as surely as skipping the backfill would have
-- rejected 'car_van' under the new one, aborting the same transaction from the
-- other direction. 'van' — not 'car' — is the only direction that is safe to
-- pick without asking anyone. Calling a real car a van LOSES it a capital
-- allowance: an under-claim, and the conservative direction this product is
-- allowed to err in. Calling a real van a car GRANTS it an allowance it may
-- not be entitled to: an over-claim, the direction this product must never
-- take. Guessing from the label would have been worse regardless of which way
-- it guessed — "White Transit" only makes the safe guess also the obviously
-- correct one here, it is not why 'van' was chosen. No filed return is
-- affected either way: quibo-live carried the empty table, so this backfill
-- only ever touches a test-project row that has not reached a real return.
--
-- THE DEFAULT IS DROPPED, not re-pointed. 20260813100000 could safely default
-- to 'car_van' because every existing row predated the question and the default
-- recorded what was already assumed. There is no such safe value here: 'van'
-- would silently strip a car's allowance and 'car' would invent one for a van.
-- New rows always carry an explicit kind — the answers route refuses a roster
-- entry without one (a 400) rather than defaulting.

alter table public.vehicles
  alter column kind drop default;

-- DROPPED BEFORE THE BACKFILL, deliberately: the old constraint only allows
-- 'car_van' and 'motorcycle', so backfilling to 'van' while it is still active
-- would itself be rejected. There is a moment here with no CHECK constraint on
-- `kind` at all — acceptable because the very next statement is the backfill,
-- and the one after that puts the new constraint straight back on, all inside
-- this migration's single transaction.
alter table public.vehicles
  drop constraint if exists vehicles_kind_check;

-- The one row this split could not leave ambiguous — see above.
update public.vehicles set kind = 'van' where kind = 'car_van';

alter table public.vehicles
  add constraint vehicles_kind_check check (kind in ('car', 'van', 'motorcycle'));

comment on column public.vehicles.kind is
  'car | van | motorcycle. Two rules read it: HMRC''s 45p/25p mileage table may be applied to a car or van but never a motorcycle (24p, which we do not compute); and under the cash basis only a CAR earns a capital allowance in box 25, a van''s purchase being an ordinary expense.';
