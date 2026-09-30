-- Waitlist membership lives on the existing lead so the offer follows the customer
-- through the token journey. A partial unique index permits historic duplicate
-- leads while ensuring only one active waitlist membership per email.
alter table public.leads
  add column waitlist_joined_at timestamptz,
  add column waitlist_notice_version text,
  add column waitlist_discount_percent smallint,
  add column waitlist_estimate_inputs jsonb,
  add column waitlist_invite_status text,
  add column waitlist_claimed_at timestamptz,
  add column waitlist_sent_at timestamptz,
  add column waitlist_message_sid text,
  add column waitlist_hold_reason text;

alter table public.leads
  add constraint leads_waitlist_discount_check
    check (waitlist_discount_percent is null or waitlist_discount_percent = 50),
  add constraint leads_waitlist_invite_status_check
    check (waitlist_invite_status is null or waitlist_invite_status in ('pending', 'sending', 'sent', 'held')),
  add constraint leads_waitlist_membership_complete_check
    check (
      (waitlist_joined_at is null and waitlist_discount_percent is null and waitlist_invite_status is null)
      or
      (waitlist_joined_at is not null and waitlist_discount_percent = 50
        and waitlist_notice_version is not null and waitlist_invite_status is not null)
    );

create unique index leads_waitlist_email_unique
  on public.leads (lower(btrim(email)))
  where waitlist_joined_at is not null;

create index leads_waitlist_invite_queue
  on public.leads (waitlist_joined_at, id)
  where waitlist_invite_status = 'pending';

-- A claim and state change happen in one transaction. Sending and held rows are
-- never reclaimed by elapsed time: a timed-out Twilio call may still have sent.
create function public.claim_waitlist_launch_batch(p_limit integer)
returns table (
  id uuid,
  name text,
  mobile text,
  email text,
  declared_monthly_pay numeric,
  waitlist_notice_version text,
  waitlist_claimed_at timestamptz
)
language sql volatile security invoker set search_path = '' as $$
  with candidates as (
    select l.id from public.leads l
    where l.waitlist_invite_status = 'pending'
    order by l.waitlist_joined_at, l.id
    limit greatest(1, least(coalesce(p_limit, 1), 20))
    for update skip locked
  )
  update public.leads l
     set waitlist_invite_status = 'sending', waitlist_claimed_at = now()
    from candidates c
   where l.id = c.id
  returning l.id, l.name, l.mobile, l.email,
            l.declared_monthly_pay, l.waitlist_notice_version, l.waitlist_claimed_at;
$$;

revoke all on function public.claim_waitlist_launch_batch(integer)
  from public, anon, authenticated;
grant execute on function public.claim_waitlist_launch_batch(integer)
  to service_role;
