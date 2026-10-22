-- A response may finalize after its expired permit was marked uncertain.
-- Reconcile that request's own cost without touching any newer permit.
create or replace function public.settle_statement_ai_admission() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.state='pending' and new.state<>'pending' then
    update public.statement_ai_admissions set
      state=case when new.cost_nano_usd is not null then 'settled' else 'uncertain' end,
      actual_nano_usd=new.cost_nano_usd,finished_at=clock_timestamp()
      where id=new.id and state in ('transmitted','uncertain');
  end if;
  return new;
end $$;
