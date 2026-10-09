-- This unused snapshot column is question-related data outside the new
-- authoritative submission history. No application code reads or writes it.
alter table public.leads drop column if exists waitlist_estimate_inputs;
