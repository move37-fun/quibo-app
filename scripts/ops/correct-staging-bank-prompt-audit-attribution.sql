-- The original repin ran through the linked staging CLI by Codex, on Gabriel's
-- instruction. A later attribution supplement mistakenly used the browser
-- admin profile as actor. Audit evidence is append-only, so correct that
-- meaning with another event; do not edit or delete either historical row.
-- Verify the linked project is quibo-test (jrfyfzmvrepjnlefimwm).
-- This checked-in copy rolls back; replace only the final ROLLBACK after review.
BEGIN;

DO $correct$
DECLARE
  v_original constant uuid := '02ac8cc3-44cb-4d6f-8544-fb68404dafb7';
  v_supplement constant uuid := '66423874-79a8-48b4-827b-e317e00544fd';
  v_related_admin constant uuid := 'cfb2467a-d3d5-452b-a680-e39511cb7925';
  v_related_email constant text := 'quibo-browser-admin@example.com';
  v_batch constant uuid := 'a3452d7b-d953-4862-8968-618a3c4665c8';
  v_lead constant uuid := '2a7893c3-303f-4a07-bfe5-4bddcd96c109';
  v_hash constant text := '2351e0284d0d9ce83aef53c1a75cfcc2301861096c603db9350020f0c1a6f56e';
BEGIN
  -- Serialize a second copy of this correction before the absence check.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_supplement::text, 22102026));
  IF NOT EXISTS (SELECT 1 FROM public.admin_audit_log
      WHERE id=v_original AND action='bank_prompt_staging_repin'
        AND lead_id=v_lead AND actor_id IS NULL AND actor_email IS NULL
        AND metadata->>'batchId'=v_batch::text AND metadata->>'newHash'=v_hash)
    OR NOT EXISTS (SELECT 1 FROM public.admin_audit_log
      WHERE id=v_supplement AND action='bank_prompt_staging_repin_attribution'
        AND actor_id=v_related_admin AND actor_email=v_related_email
        AND metadata->>'originalAuditId'=v_original::text)
    OR NOT EXISTS (SELECT 1 FROM public.document_batches
      WHERE id=v_batch AND lead_id=v_lead
        AND prompt_version_ids->>'bank_parse'='5f8e66ab-e0ff-4133-b362-d8c732eee491')
    OR EXISTS (SELECT 1 FROM public.admin_audit_log
      WHERE action='bank_prompt_staging_repin_attribution_correction'
        AND metadata->>'incorrectSupplementAuditId'=v_supplement::text) THEN
    RAISE EXCEPTION 'Audit correction evidence changed or already recorded';
  END IF;

  -- A linked CLI operation has no app-admin actor. The browser admin profile
  -- was used for surrounding publication and hold actions, not this SQL.
  INSERT INTO public.admin_audit_log
    (action,subject_type,subject_id,lead_id,outcome,metadata)
  VALUES
    ('bank_prompt_staging_repin_attribution_correction','lead',v_lead::text,v_lead,
     'success',jsonb_build_object(
       'originalAuditId',v_original,'incorrectSupplementAuditId',v_supplement,
       'batchId',v_batch,'actualExecutor','Codex agent via linked staging CLI',
       'authorizingUser','Gabriel, 22 Oct 2026 conversation',
       'relatedAdminIdentity',jsonb_build_object('id',v_related_admin,'email',v_related_email),
       'correction','The related browser admin did not execute the repin SQL'));
END;
$correct$;

SELECT id,action,actor_id,actor_email,
  metadata->>'incorrectSupplementAuditId' AS corrected_audit_id
  FROM public.admin_audit_log
  WHERE action='bank_prompt_staging_repin_attribution_correction'
    AND metadata->>'incorrectSupplementAuditId'='66423874-79a8-48b4-827b-e317e00544fd';
ROLLBACK;
