-- Structured explanation of AI-identified personal spending. Existing rows
-- remain null and are shown as Other personal spending.
alter table public.categorize_proposals
  add column personal_reason text null
  check (personal_reason in ('food_shopping', 'ordinary_clothing', 'other'));
