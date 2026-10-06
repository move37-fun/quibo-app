-- A verified adoption moves the slim vehicle registry to the profile. The
-- original upload token still proves its lead, so it must retain access to
-- vehicles declared on that lead and respect choices made on linked cases.
create or replace function public.tg_question_submissions_vehicle_method()
returns trigger language plpgsql set search_path = '' as $$
declare
  entry jsonb;
  v_vehicle_id uuid;
  v_method text;
  v_locked_method text;
  v_owner_profile_id uuid;
  v_pending_methods jsonb := '{}'::jsonb;
begin
  select coalesce(new.profile_id, l.verified_profile_id)
    into v_owner_profile_id
  from public.leads l
  where l.id = new.lead_id;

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
          (new.profile_id is null and v.created_lead_id = new.lead_id
            and (v.lead_id = new.lead_id
              or (v_owner_profile_id is not null
                and v.profile_id = v_owner_profile_id)))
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
      q.lead_id = new.lead_id
      or (
        v_owner_profile_id is not null
        and (
          q.profile_id = v_owner_profile_id
          or q.lead_id in (
            select id from public.leads
            where verified_profile_id = v_owner_profile_id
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
revoke all on function public.tg_question_submissions_vehicle_method()
  from public, anon, authenticated;
