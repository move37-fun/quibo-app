-- What KIND of vehicle each one is — car/van or motorcycle.
--
-- WHY THIS COLUMN EXISTS, and it is not a taxonomy nicety. HMRC's approved
-- mileage allowance is per vehicle type: 45p then 25p for cars and vans, but
-- 24p for motorcycles. `MILEAGE_RATE_TIERS` (config/live-questions.ts) holds the
-- car-and-van table only, so without this column a motorcycle's business miles
-- run through the car rate and claim NEARLY DOUBLE the approved amount — on a
-- figure the subcontractor signs, and one that reconciles perfectly against
-- every other box on the return.
--
-- Aaron ruled out BUILDING the motorcycle rate on 2026-08-10 ("motorcycle
-- complicates things and would be extremely rare… I don't think it's worth the
-- build"). So the product asks the question and routes a motorcycle to a human
-- instead of to a rate we do not hold: recompute records those miles, EXCLUDES
-- them from box 20, and names the omission via the
-- `mileage_motorcycle_not_supported` withheld reason.
--
-- DEFAULT 'car_van' IS SAFE HERE, and only because of what the data is. Every
-- existing row predates the question, so no customer has ever told us they ride
-- a motorcycle; the default records what was already assumed rather than
-- inventing an answer. New rows always carry an explicit value — the answers
-- route REFUSES a roster entry without one (a 400) rather than defaulting,
-- because defaulting an absent kind is exactly how a motorcycle would land on
-- the 45p rate silently.

alter table public.vehicles
  add column if not exists kind text not null default 'car_van';

-- Constrained rather than free text: the TS union is the source of truth, and a
-- value outside it would read back through `isVehicleKind`'s fallback as
-- car/van — turning a typo into an over-claim instead of an error.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'vehicles_kind_check'
  ) then
    alter table public.vehicles
      add constraint vehicles_kind_check check (kind in ('car_van', 'motorcycle'));
  end if;
end $$;

comment on column public.vehicles.kind is
  'car_van | motorcycle. Decides whether HMRC''s 45p/25p car-and-van mileage table may be applied at all — a motorcycle is 24p, which we do not compute, so its miles are withheld from box 20 for manual pricing.';
