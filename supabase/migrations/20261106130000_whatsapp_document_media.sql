-- Inbound Meta WhatsApp documents are copied to a private bucket for durable admin access.
alter table public.whatsapp_messages
  add column if not exists media_id text,
  add column if not exists media_filename text,
  add column if not exists media_mime_type text,
  add column if not exists media_storage_path text,
  add column if not exists media_state text
    check (media_state in ('pending', 'ready', 'unavailable'));

insert into storage.buckets (id, name, public, file_size_limit)
values ('whatsapp-documents', 'whatsapp-documents', false, 15728640)
on conflict (id) do nothing;

-- No storage policies: only the service-role client may read or write these files.
