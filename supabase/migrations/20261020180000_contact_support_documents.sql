-- Paid-return support attachments have their own private bucket and manifest.
-- They never enter the automated statement parsing or expense pipeline.
alter table public.contact_enquiries
  add column if not exists lead_id uuid references public.leads(id) on delete set null,
  add column if not exists attachments jsonb not null default '[]'::jsonb
    check (jsonb_typeof(attachments) = 'array');

create index if not exists contact_enquiries_lead_id_idx
  on public.contact_enquiries (lead_id) where lead_id is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contact-documents', 'contact-documents', false, 15728640, array['application/pdf'])
on conflict (id) do nothing;

-- No storage policies: only the server's service-role client can read or write.
comment on column public.contact_enquiries.attachments is
  'Private contact-documents objects, linked to the server-verified paid case.';
