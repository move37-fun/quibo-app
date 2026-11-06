-- Browser return and Stripe webhook may finish the same payment together.
-- Lock the lead while selecting or minting its private upload token, so both
-- fulfillment paths receive exactly the same live link.
create or replace function public.ensure_ad_upload_link(
  p_lead_id uuid,
  p_expires_at timestamptz
) returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_token text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 0));
  select upload_token into v_token
    from public.upload_links
   where lead_id = p_lead_id
     and revoked_at is null
     and token_expires_at > now()
   order by created_at desc
   limit 1;
  if v_token is not null then return v_token; end if;

  v_token := gen_random_uuid()::text;
  insert into public.upload_links (lead_id, upload_token, token_expires_at)
  values (p_lead_id, v_token, p_expires_at);
  return v_token;
end;
$$;

revoke all on function public.ensure_ad_upload_link(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.ensure_ad_upload_link(uuid, timestamptz)
  to service_role;
