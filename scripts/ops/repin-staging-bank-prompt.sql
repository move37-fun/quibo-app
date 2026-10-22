-- One-time staging repair for the 22 Oct 2026 thirteen-file bank batch.
-- Run only against quibo-test (project jrfyfzmvrepjnlefimwm). Verify the linked
-- project before execution. The checked-in script ALWAYS rolls back. The operator
-- may replace only the final ROLLBACK with COMMIT after the negative tests and
-- valid dry run pass. Do not reuse this file for another batch.
BEGIN;
-- This table has no batch FK. SHARE blocks a new held-file INSERT until the
-- manifest check and repin commit together; batch/document row locks alone do not.
LOCK TABLE public.statement_file_decisions IN SHARE MODE;

DO $repair$
DECLARE
  v_batch public.document_batches%rowtype;
  v_old_id constant uuid := 'a6875eb6-30ad-4db6-8abf-a427ddc85f18';
  v_new_id constant uuid := '5f8e66ab-e0ff-4133-b362-d8c732eee491';
  v_old_hash constant text := 'e2849ab622247a15325f765813dfd05fdf3f6208ec42c53391c654a2e2b4db76';
  v_new_hash constant text := '2351e0284d0d9ce83aef53c1a75cfcc2301861096c603db9350020f0c1a6f56e';
  v_expected constant jsonb := '[
    {"id":"0104f530-3059-45ce-b316-f511669235ce","index":0,"sha":"5459b5d1160f0e5ae71b968a3531fd223919d18cf0112c14ea04be9ca523e188","outcome":"failed"},
    {"id":"bc3fb262-fc2f-4e9a-8cd8-c03404828d8b","index":1,"sha":"cae254b21ace60b8cb1126fe13d3321cf20626e1d43bd16ff548cfca07f129f2","outcome":"failed"},
    {"id":"4a941d41-1e82-4f3a-bdeb-986848344b5c","index":2,"sha":"db3586c16ca791e00fa098c866c9d16c9a391051ffdb15dedc3aa50e7d5008ee","outcome":"reconciled"},
    {"id":"cba76f83-79e4-481f-9300-4b801207b885","index":3,"sha":"0a41a5e2e881332bf7eba68062708fe976325ddf4c8a9a597af3e75351625a3a","outcome":"failed"},
    {"id":"c37f7267-67d7-4ff4-8e0a-c734a1a43564","index":4,"sha":"5fd5cd1f4824916fea5afaa522af0a6f9cc85502d58c9d5528d7128de1be20b4","outcome":"failed"},
    {"id":"e9fe434b-917d-4a6b-bccc-e1fee23636c1","index":5,"sha":"efa7f7aa0b431b3b0be7bb93ea1a6e654e3f036e10df11e3be7e2d31f8e53564","outcome":"failed"},
    {"id":"3b93b002-0fed-438f-bca0-68dfbc3203bf","index":6,"sha":"5e5d0e93b40395c41ead49d995cf14e4a206508984611ff48dfcea9b99961071","outcome":"reconciled"},
    {"id":"b1f525f8-a5c3-45e8-aec1-2213983972b3","index":7,"sha":"80b10ef779bdea702e291eecd983b2c8acfa5edb1628cd93902883aea13a1328","outcome":"failed"},
    {"id":"c0eab29d-aaac-40a6-b310-0aadd5547414","index":8,"sha":"81473e306fa63765c3dd951c1146f91f46bf246ee5a4d0db08f391879783f3d9","outcome":"reconciled"},
    {"id":"98878c40-d363-4e79-aa7b-12ce6d222497","index":9,"sha":"e7fbe7d6be352f501fe9321de1cea9ade72ba3bab4576e2fc5ef896d3b5b40e2","outcome":"failed"},
    {"id":"b4e2c654-9ccd-4a43-af86-e1e168bd1466","index":10,"sha":"cda6d5b650adba63c46290cb47be734ec56e3e0a7ecd19f421c946b87ceef753","outcome":"reconciled"},
    {"id":"0f7895ae-6ef3-4f07-b287-77d2cfac69a7","index":11,"sha":"9a9f0b3f512c3966c855f9b2cf889e5e036d2d659e8af9fde60cff60d317daaa","outcome":"failed"},
    {"id":"f56adbbe-9998-4501-bcb6-5757efb154e1","index":12,"sha":"d2b29e1b5d88584f56f7114e3dbeb5d17ff7db4e53eef4da6f503913012db670","outcome":"failed"}
  ]';
  v_updated integer;
BEGIN
  SELECT * INTO v_batch FROM public.document_batches
    WHERE id = 'a3452d7b-d953-4862-8968-618a3c4665c8' FOR UPDATE;
  IF NOT FOUND OR v_batch.lead_id IS DISTINCT FROM '2a7893c3-303f-4a07-bfe5-4bddcd96c109'::uuid
    OR v_batch.intake_kind <> 'statement' OR v_batch.superseded_at IS NOT NULL
    OR v_batch.prompt_version_ids->>'bank_parse' IS DISTINCT FROM v_old_id::text THEN
    RAISE EXCEPTION 'Batch identity, state, or old bank prompt pin changed';
  END IF;

  -- Row locks prevent a concurrent document mutation or FK-backed claim insert
  -- from changing the manifest while its eligibility is being checked.
  PERFORM 1 FROM public.documents WHERE batch_id = v_batch.id FOR UPDATE;
  PERFORM 1 FROM public.leads WHERE id = v_batch.lead_id FOR UPDATE;
  PERFORM 1 FROM public.ai_prompt_versions WHERE id IN (v_old_id,v_new_id) FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM public.ai_prompt_versions
      WHERE id=v_old_id AND kind='bank_parse' AND content_sha256=v_old_hash)
    OR NOT EXISTS (SELECT 1 FROM public.ai_prompt_versions
      WHERE id=v_new_id AND kind='bank_parse' AND status='published'
        AND is_active AND content_sha256=v_new_hash) THEN
    RAISE EXCEPTION 'Reviewed published bank prompt changed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments WHERE lead_id=v_batch.lead_id AND status='succeeded') THEN
    RAISE EXCEPTION 'Paid case cannot be repinned';
  END IF;
  IF (SELECT count(*) FROM public.documents WHERE batch_id=v_batch.id) <> 13
    OR jsonb_array_length(v_expected) <> 13
    OR (SELECT count(DISTINCT expected->>'id') FROM jsonb_array_elements(v_expected) AS expected) <> 13 THEN
    RAISE EXCEPTION 'Batch manifest count changed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_expected) AS expected
    LEFT JOIN public.documents d ON d.id=(expected->>'id')::uuid
    WHERE d.batch_id IS DISTINCT FROM v_batch.id OR d.file_index IS DISTINCT FROM (expected->>'index')::integer
      OR d.sha256 IS DISTINCT FROM expected->>'sha' OR d.document_type <> 'bank'
      OR d.storage_bucket <> 'bank-statements' OR d.removed_at IS NOT NULL
      OR (SELECT a.outcome FROM public.document_parse_attempts a
          WHERE a.document_id=d.id AND a.test_run_id IS NULL
          ORDER BY a.parsed_at DESC,a.id DESC LIMIT 1) IS DISTINCT FROM expected->>'outcome'
  ) THEN
    RAISE EXCEPTION 'Document fingerprint or latest parse status changed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.statement_file_decisions WHERE batch_id=v_batch.id)
    OR EXISTS (SELECT 1 FROM public.document_pipeline_steps
       WHERE batch_id=v_batch.id AND outcome='claimed' AND lease_expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'Held file or live pipeline claim blocks repair';
  END IF;

  UPDATE public.document_batches
    SET prompt_version_ids=jsonb_set(prompt_version_ids,'{bank_parse}',to_jsonb(v_new_id::text),false)
    WHERE id=v_batch.id AND prompt_version_ids->>'bank_parse'=v_old_id::text;
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  IF v_updated<>1 THEN RAISE EXCEPTION 'Batch pin update did not affect exactly one row'; END IF;

  -- Linked CLI execution has no authenticated app-admin actor. Keep actor
  -- columns null and describe the agent execution and human authorization.
  INSERT INTO public.admin_audit_log(action,subject_type,subject_id,lead_id,outcome,metadata)
    VALUES('bank_prompt_staging_repin','lead',v_batch.lead_id::text,v_batch.lead_id,'success',
      jsonb_build_object('batchId',v_batch.id,'oldVersionId',v_old_id,'newVersionId',v_new_id,
        'oldHash',v_old_hash,'newHash',v_new_hash,
        'failedDocumentIds',(SELECT jsonb_agg(expected->>'id' ORDER BY (expected->>'index')::integer)
          FROM jsonb_array_elements(v_expected) AS expected WHERE expected->>'outcome'='failed'),
        'reason','Gabriel-authorized staging repair of unpublished balance-forward bank prompt',
        'execution','Codex agent via linked staging CLI',
        'authorization','Gabriel instruction in 22 Oct 2026 conversation'));
END;
$repair$;

SELECT id,prompt_version_ids->>'bank_parse' AS bank_parse_pin
  FROM public.document_batches WHERE id='a3452d7b-d953-4862-8968-618a3c4665c8';
ROLLBACK;
