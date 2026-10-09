-- Clean-slate question store. Existing answer data is intentionally discarded:
-- the product owner confirmed that there are no real or paid users to backfill.
create table public.question_submissions (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  lead_id uuid not null,
  profile_id uuid,
  tax_year text,
  source text not null check (source in ('capture', 'meta_form', 'questions', 'transaction')),
  submitted_at timestamptz not null default now(),
  payload jsonb not null,
  constraint question_submissions_payload_check check (
    jsonb_typeof(payload) = 'object'
    and coalesce(payload -> 'version' = '1'::jsonb, false)
    and coalesce(jsonb_typeof(payload -> 'entries') = 'array', false)
    and pg_column_size(payload) <= 1048576
  )
);
create index question_submissions_lead_seq
  on public.question_submissions (lead_id, seq);
create index question_submissions_profile_seq
  on public.question_submissions (profile_id, seq)
  where profile_id is not null;
alter table public.question_submissions enable row level security;
revoke all on public.question_submissions from anon, authenticated;

create function public.tg_question_submissions_insert_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'question submissions are append-only';
end;
$$;
create trigger question_submissions_insert_only
  before update or delete on public.question_submissions
  for each row execute function public.tg_question_submissions_insert_only();
revoke all on function public.tg_question_submissions_insert_only()
  from public, anon, authenticated;

-- Rebuild the vehicle registry as identity and ownership only. Its previous
-- customer descriptions have no history and are intentionally discarded.
drop table public.expense_method_locks;
drop table public.vehicles;
create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  created_lead_id uuid not null,
  profile_id uuid,
  lead_id uuid,
  created_at timestamptz not null default now(),
  constraint vehicles_one_owner check (
    (profile_id is null) <> (lead_id is null)
  )
);
create index vehicles_profile_id_idx
  on public.vehicles (profile_id, created_at);
create index vehicles_lead_id_idx
  on public.vehicles (lead_id, created_at);
alter table public.vehicles enable row level security;
revoke all on public.vehicles from anon, authenticated;
create trigger vehicles_no_delete
  before delete on public.vehicles
  for each statement execute function public.tg_vehicles_no_delete();
alter table public.leads
  add column verified_profile_id uuid;
create index leads_verified_profile_id_idx
  on public.leads (verified_profile_id)
  where verified_profile_id is not null;
comment on table public.vehicles is
  'Server-issued vehicle IDs and ownership only. Labels, kinds and method choices are in question_submissions.';

-- A vehicle declaration and its immutable ID either both land or neither does.
create function public.create_vehicle_with_submission(
  p_lead_id uuid, p_profile_id uuid, p_label text, p_kind text, p_tax_year text
)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  if length(btrim(p_label)) not between 1 and 60
    or p_kind not in ('car', 'van', 'motorcycle')
    or p_lead_id is null then
    raise exception 'invalid vehicle declaration';
  end if;
  if p_profile_id is not null and not exists (
    select 1 from public.leads
    where id = p_lead_id and verified_profile_id = p_profile_id
  ) then
    raise exception 'vehicle lead is not owned by verified profile';
  end if;
  insert into public.vehicles (profile_id, lead_id, created_lead_id)
  values (
    p_profile_id,
    case when p_profile_id is null then p_lead_id else null end,
    p_lead_id
  ) returning id into v_id;
  insert into public.question_submissions
    (lead_id, profile_id, tax_year, source, payload)
  values (
    p_lead_id, p_profile_id, p_tax_year, 'questions',
    jsonb_build_object('version', 1, 'entries', jsonb_build_array(
      jsonb_build_object('type', 'vehicle', 'vehicleId', v_id,
        'label', btrim(p_label), 'kind', p_kind)
    ))
  );
  return v_id;
end;
$$;
revoke all on function public.create_vehicle_with_submission(uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_vehicle_with_submission(uuid, uuid, text, text, text)
  to service_role;

-- The authorization row stores the greatest sequence of a submission that
-- includes a transaction decision. Only those rows advance this revision.
create or replace function public.tg_return_authorizations_current_dispositions()
returns trigger language plpgsql set search_path = '' as $$
declare
  current_revision bigint;
  current_removal_revision bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.lead_id::text, 9172026)
  );
  select coalesce(max(q.seq), 0) into current_revision
  from public.question_submissions q
  where q.lead_id = new.lead_id
    and exists (
      select 1 from jsonb_array_elements(q.payload -> 'entries') e
      where e ->> 'type' = 'disposition'
    );
  if current_revision <> new.disposition_revision then
    raise exception 'return authorization disposition revision is stale';
  end if;
  select count(*) into current_removal_revision
  from public.customer_document_removals
  where lead_id = new.lead_id;
  if current_removal_revision <> new.document_removal_revision then
    raise exception 'return authorization document revision is stale';
  end if;
  return new;
end;
$$;

create function public.tg_question_submissions_before_authorization()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from jsonb_array_elements(new.payload -> 'entries') e
    where e ->> 'type' = 'disposition'
  ) then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.lead_id::text, 9172026)
    );
    if exists (
      select 1 from public.return_authorizations ra
      where ra.lead_id = new.lead_id
    ) then
      raise exception 'transaction decisions are closed after authorization'
        using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;
create trigger question_submissions_before_authorization
  before insert on public.question_submissions
  for each row execute function public.tg_question_submissions_before_authorization();
revoke all on function public.tg_question_submissions_before_authorization()
  from public, anon, authenticated;

-- A method choice is permanent for this vehicle across the verified person's
-- cases. Read from JSON, never from a second lock table. The vehicle advisory
-- lock serializes simultaneous choices before either submission can commit.
create function public.tg_question_submissions_vehicle_method()
returns trigger language plpgsql set search_path = '' as $$
declare
  entry jsonb;
  v_vehicle_id uuid;
  v_method text;
  v_locked_method text;
  v_pending_methods jsonb := '{}'::jsonb;
begin
  for entry in select value from jsonb_array_elements(new.payload -> 'entries')
  loop
    if entry ->> 'type' = 'method_lock' then
      v_vehicle_id := (entry ->> 'vehicleId')::uuid;
      v_method := entry ->> 'method';
    elsif entry ->> 'type' = 'answer'
      and entry -> 'answer' ->> 'kind' = 'motor_method' then
      v_vehicle_id := (entry -> 'answer' ->> 'vehicleId')::uuid;
      v_method := entry -> 'answer' ->> 'method';
    else
      continue;
    end if;
    if v_method not in ('mileage', 'actuals') or v_method is null then
      raise exception 'invalid vehicle method';
    end if;
    if v_pending_methods ? v_vehicle_id::text
      and v_pending_methods ->> v_vehicle_id::text <> v_method then
      raise exception 'conflicting vehicle methods in one submission';
    end if;
    v_pending_methods := jsonb_set(
      v_pending_methods, array[v_vehicle_id::text], to_jsonb(v_method)
    );
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_vehicle_id::text, 9172027)
    );
    if not exists (
      select 1 from public.vehicles v
      where v.id = v_vehicle_id
        and (
          (new.profile_id is null and v.lead_id = new.lead_id)
          or (new.profile_id is not null and v.profile_id = new.profile_id)
        )
    ) then
      raise exception 'vehicle is not owned by submission actor';
    end if;
    select case
      when old_entry ->> 'type' = 'method_lock'
        then old_entry ->> 'method'
      else old_entry -> 'answer' ->> 'method'
    end into v_locked_method
    from public.question_submissions q
    cross join lateral jsonb_array_elements(q.payload -> 'entries') old_entry
    where (
      (new.profile_id is null and q.lead_id = new.lead_id)
      or (
        new.profile_id is not null
        and (
          q.profile_id = new.profile_id
          or q.lead_id in (
            select id from public.leads
            where verified_profile_id = new.profile_id
          )
        )
      )
    )
      and (
        (old_entry ->> 'type' = 'method_lock'
          and old_entry ->> 'vehicleId' = v_vehicle_id::text)
        or (old_entry ->> 'type' = 'answer'
          and old_entry -> 'answer' ->> 'kind' = 'motor_method'
          and old_entry -> 'answer' ->> 'vehicleId' = v_vehicle_id::text)
      )
    order by q.seq asc
    limit 1;
    if v_locked_method is not null and v_locked_method <> v_method then
      raise exception 'vehicle method is locked to %', v_locked_method
        using errcode = '55000';
    end if;
  end loop;
  return new;
end;
$$;
create trigger question_submissions_vehicle_method
  before insert on public.question_submissions
  for each row execute function public.tg_question_submissions_vehicle_method();
revoke all on function public.tg_question_submissions_vehicle_method()
  from public, anon, authenticated;

-- This narrow projection is used by token estimates and the waitlist SQL.
-- A malformed or wrong-unit entry cannot become a customer-facing figure.
create function public.current_capture_monthly_pay(p_lead_id uuid)
returns numeric language sql stable security invoker set search_path = '' as $$
  select case
    when e ->> 'type' = 'capture'
      and e ->> 'questionId' = 'capture.monthly_pay_net_cis'
      and e ->> 'unit' = 'GBP_per_month_net_of_CIS'
      and jsonb_typeof(e -> 'value') = 'number'
      and (e ->> 'value')::numeric > 0
    then (e ->> 'value')::numeric
    else null
  end
  from public.question_submissions q
  cross join lateral jsonb_array_elements(q.payload -> 'entries') e
  where q.lead_id = p_lead_id
    and e ->> 'questionId' = 'capture.monthly_pay_net_cis'
  order by q.seq desc
  limit 1;
$$;
revoke all on function public.current_capture_monthly_pay(uuid)
  from public, anon, authenticated;
grant execute on function public.current_capture_monthly_pay(uuid)
  to service_role;

-- One transaction creates the lead and its initial answer submission.
create function public.create_lead_with_submission(p_lead jsonb, p_payload jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  if not coalesce(p_payload -> 'version' = '1'::jsonb, false)
    or not coalesce(jsonb_typeof(p_payload -> 'entries') = 'array', false)
    then
    raise exception 'invalid capture submission';
  end if;
  insert into public.leads (
    product, source, campaign, name, mobile, email, consent, consent_at,
    consent_method, consent_evidence_ref, consent_statement_version,
    whatsapp_opt_in, import_batch_id, ref, session_id, tax_year,
    tax_year_source, tax_region, cohort
  ) values (
    p_lead ->> 'product', p_lead ->> 'source', p_lead ->> 'campaign',
    p_lead ->> 'name', p_lead ->> 'mobile', p_lead ->> 'email',
    (p_lead ->> 'consent')::boolean,
    (p_lead ->> 'consent_at')::timestamptz,
    p_lead ->> 'consent_method', p_lead ->> 'consent_evidence_ref',
    p_lead ->> 'consent_statement_version',
    (p_lead ->> 'whatsapp_opt_in')::boolean,
    (p_lead ->> 'import_batch_id')::uuid, p_lead ->> 'ref',
    p_lead ->> 'session_id', p_lead ->> 'tax_year',
    p_lead ->> 'tax_year_source', p_lead ->> 'tax_region',
    p_lead ->> 'cohort'
  ) returning id into v_id;
  if jsonb_array_length(p_payload -> 'entries') > 0 then
    insert into public.question_submissions (lead_id, source, tax_year, payload)
    values (
      v_id,
      case when p_lead ->> 'consent_method' = 'meta_lead_form'
        then 'meta_form' else 'capture' end,
      p_lead ->> 'tax_year',
      p_payload
    );
  end if;
  return v_id;
end;
$$;
revoke all on function public.create_lead_with_submission(jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_lead_with_submission(jsonb, jsonb)
  to service_role;

drop function public.claim_waitlist_launch_batch(integer);
create function public.claim_waitlist_launch_batch(p_limit integer)
returns table (
  id uuid, name text, mobile text, email text, declared_monthly_pay numeric,
  waitlist_notice_version text, waitlist_claimed_at timestamptz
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
    public.current_capture_monthly_pay(l.id),
    l.waitlist_notice_version, l.waitlist_claimed_at;
$$;
revoke all on function public.claim_waitlist_launch_batch(integer)
  from public, anon, authenticated;
grant execute on function public.claim_waitlist_launch_batch(integer)
  to service_role;

drop table public.transaction_dispositions;
drop table public.live_question_answers;
alter table public.leads
  drop column if exists cis_status,
  drop column if exists already_filed,
  drop column if exists income_band,
  drop column if exists self_described_trade,
  drop column if exists asset_purchases,
  drop column if exists asset_disposals,
  drop column if exists declared_monthly_pay,
  drop column if exists capture_answers;
