-- A first-party redirect for each Quibo link in an outbound WhatsApp message.
-- The destination can contain a case credential, so only the service role may read it.
-- message_id is assigned before sending and deliberately has no FK: a provider can
-- accept the message even when the later whatsapp_messages insert fails.
create table public.whatsapp_tracked_links (
  id text primary key,
  message_id uuid not null,
  destination_url text not null,
  created_at timestamptz not null default now(),
  first_clicked_at timestamptz,
  preview_count integer not null default 0 check (preview_count >= 0)
);

create index whatsapp_tracked_links_message_id_idx
  on public.whatsapp_tracked_links (message_id);

alter table public.whatsapp_tracked_links enable row level security;
revoke all on table public.whatsapp_tracked_links from anon, authenticated;

comment on table public.whatsapp_tracked_links is
  'Private redirect mappings for outbound WhatsApp links. destination_url may contain a case access token; service role only.';

-- The mapping cannot have an FK because it is created before the message row, so
-- delete it explicitly when the associated contact history is removed.
create function public.delete_whatsapp_tracked_links_with_message()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  delete from public.whatsapp_tracked_links where message_id = old.id;
  return old;
end;
$$;
revoke all on function public.delete_whatsapp_tracked_links_with_message()
  from public, anon, authenticated;

create trigger delete_whatsapp_tracked_links_with_message
after delete on public.whatsapp_messages
for each row execute function public.delete_whatsapp_tracked_links_with_message();
