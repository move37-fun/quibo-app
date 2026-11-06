-- A Facebook payment token can open more than one Stripe Checkout Session.
-- Only one successful ad purchase may become a case entitlement; a later
-- successful charge is refunded by the fulfillment path.
create unique index if not exists payments_one_ad_purchase_per_lead
  on public.payments (lead_id)
  where cohort in ('ad-upfront-49', 'ad-guided-149')
    and status = 'succeeded'
    and lead_id is not null;
