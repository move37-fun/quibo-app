-- Nullable attribution preserves historical enquiries and older form clients.
-- Route templates only: no private tokens, query parameters or fragments.
alter table public.contact_enquiries
  add column if not exists source_page text,
  add column if not exists entry_point text;

comment on column public.contact_enquiries.source_page is
  'Sanitized page route template where the form was submitted; private route identifiers are masked. Not an ownership proof.';
comment on column public.contact_enquiries.entry_point is
  'Form placement identifier, such as step-header, paid-return, footer or contact-page. Client-reported attribution.';
