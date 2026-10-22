/** Generate the one-time seed from the pre-registry prompt builders. */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { seedPromptTemplate } from "../lib/ai-testing/prompt-template";
import { PROMPT_KINDS } from "../lib/ai-testing/types";

const rows = PROMPT_KINDS.map((kind) => {
  const template = seedPromptTemplate(kind);
  const delimiter = `$seed_${kind}$`;
  if (template.includes(delimiter)) throw new Error("Unsafe SQL delimiter");
  const hash = createHash("sha256").update(template).digest("hex");
  return `  ('${kind}',1,'published',true,${delimiter}${template}${delimiter},'${hash}','system:seed')`;
}).join(",\n");

const sql = `-- Prompt registry seed and atomic live-batch pinning. The four templates below
-- render byte-for-byte like the former hard-coded instructions at this revision.
alter table public.document_batches add column prompt_version_ids jsonb
  check (prompt_version_ids is null or jsonb_typeof(prompt_version_ids)='object');

insert into public.ai_prompt_versions
  (kind,version,status,is_active,prompt_text,content_sha256,created_by)
values
${rows};

create function public.pin_live_prompt_versions(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_pinned jsonb;
  v_active jsonb;
  v_count integer;
begin
  select b.prompt_version_ids into v_pinned
    from public.document_batches b
    left join public.leads l on l.id=b.lead_id
    where b.id=p_batch_id and coalesce(l.is_test,false)=false
    for update of b;
  if not found then raise exception 'Live document batch not found'; end if;
  if v_pinned is not null then return v_pinned; end if;
  select count(*),jsonb_object_agg(kind,id::text) into v_count,v_active
    from public.ai_prompt_versions where is_active=true and status='published';
  if v_count<>4 then raise exception 'Active AI prompt set is incomplete'; end if;
  update public.document_batches set prompt_version_ids=v_active where id=p_batch_id;
  return v_active;
end $$;
revoke all on function public.pin_live_prompt_versions(uuid) from public,anon,authenticated;
grant execute on function public.pin_live_prompt_versions(uuid) to service_role;
`;

writeFileSync(
  "supabase/migrations/20261013200000_ai_prompt_seed_and_pin.sql",
  sql,
);
