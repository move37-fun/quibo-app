-- Freeze the customer's explanation alongside the append-only purchase figures.
-- Existing records stay NULL; their historical PDFs and fingerprints remain valid.
alter table public.return_authorizations
  add column calculation_breakdown jsonb;

alter table public.return_authorizations
  add constraint return_calculation_breakdown_shape check (
    calculation_breakdown is null or (
      jsonb_typeof(calculation_breakdown) = 'object'
      and calculation_breakdown->'version' = '1'::jsonb
      and case when jsonb_typeof(calculation_breakdown->'rows') = 'array'
        then jsonb_array_length(calculation_breakdown->'rows') > 0
        else false end
    ) is true
  );
