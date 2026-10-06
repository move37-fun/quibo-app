-- Serialize all card attempts for the same purchase before Stripe is contacted.
-- No existing rows or prices change. Read/claim failures keep charging closed.
create or replace function public.claim_filing_fee_charge(p_payment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  purchase_lead uuid;
  payment_status text;
  intent_id text;
  claimed_at timestamptz;
begin
  select lead_id into purchase_lead from public.payments where id = p_payment_id;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(purchase_lead::text, p_payment_id::text), 0));
  select status, stripe_payment_intent_id, updated_at into payment_status, intent_id, claimed_at from public.payments where id = p_payment_id for update;
  if purchase_lead is not null and exists (
    select 1 from public.payments where lead_id = purchase_lead and id <> p_payment_id and status in ('charge_pending', 'succeeded')
  ) then return false; end if;
  -- A lost response can replay only the SAME payment and stable Stripe key.
  -- Never release a pending purchase merely because its HTTP response was lost.
  if payment_status = 'charge_pending' then
    return intent_id is null and claimed_at > now() - interval '23 hours';
  end if;
  if payment_status not in ('mandate_saved', 'failed') then return false; end if;
  update public.payments set status = 'charge_pending', updated_at = now() where id = p_payment_id;
  return true;
end;
$$;
revoke all on function public.claim_filing_fee_charge(uuid) from public, anon, authenticated;
grant execute on function public.claim_filing_fee_charge(uuid) to service_role;
