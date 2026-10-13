-- The default customer list applies its test exclusion before search/count/page.
-- Returning a JSON envelope keeps the count and selected rows from one snapshot.
create function public.list_admin_leads_page(
  p_include_test boolean,p_search text,p_sort text,p_desc boolean,p_offset integer,p_limit integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_search text := lower(btrim(coalesce(p_search,'')));
  v_sort text := coalesce(p_sort,'created_at');
  v_rows jsonb;
  v_count bigint;
begin
  if length(v_search)>80 or p_offset is null or p_offset<0
    or p_limit is null or p_limit<1 or p_limit>100
    or v_sort not in ('created_at','name','email','mobile','product','source') then
    raise exception 'Invalid leads page' using errcode='22023';
  end if;
  execute pg_catalog.format($query$
    with filtered as materialized (
      select id,created_at,name,email,mobile,product,source,campaign,
        consent,consent_method,assigned_to,is_test from public.leads l
      where ($1 or l.is_test=false)
        and ($2='' or pg_catalog.strpos(lower(coalesce(l.name,'')),$2)>0
          or pg_catalog.strpos(lower(coalesce(l.email,'')),$2)>0
          or pg_catalog.strpos(lower(coalesce(l.mobile,'')),$2)>0)
    )
    select count(*)::bigint,
      coalesce((select jsonb_agg(to_jsonb(page)) from (
        select * from filtered order by %I %s nulls last,id desc offset $3 limit $4
      ) page),'[]'::jsonb)
    from filtered$query$,v_sort,case when coalesce(p_desc,true) then 'desc' else 'asc' end)
    using coalesce(p_include_test,false),v_search,p_offset,p_limit into v_count,v_rows;
  return jsonb_build_object('rows',v_rows,'total',v_count);
end $$;

revoke all on function public.list_admin_leads_page(boolean,text,text,boolean,integer,integer)
  from public,anon,authenticated;
grant execute on function public.list_admin_leads_page(boolean,text,text,boolean,integer,integer)
  to service_role;
