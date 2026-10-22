-- ON CONFLICT(message_sid) cannot infer the previous partial unique index.
-- Ordinary PostgreSQL uniqueness already permits multiple NULLs, so admin changes
-- still coexist, while both providers' webhook upserts can persist suppression.
-- One atomic block also avoids a gap with no uniqueness during deployment.
do $$
begin
  drop index if exists public.whatsapp_consent_events_message_sid_key;
  create unique index whatsapp_consent_events_message_sid_key
    on public.whatsapp_consent_events (message_sid);
end $$;
