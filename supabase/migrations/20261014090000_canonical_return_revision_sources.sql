-- Canonical source inputs must advance the existing return-revision counter.
-- Keep legacy triggers during compatibility. Source versions are monotonic
-- invalidation tokens, not counts used in any financial calculation.
do $$ declare t text; begin
  foreach t in array array['upload_links','document_batches','documents','document_parse_attempts'] loop
    execute format('create trigger return_revision_source after insert or update or delete on public.%I for each row execute function public.tg_return_revision_source()',t);
  end loop;
end $$;
