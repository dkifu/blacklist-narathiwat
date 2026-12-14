-- CCTV_LPR_LANDSCAPE_REVIEW_V1
-- Keep per-case Blacklist/report review fields within the existing case row and RLS.
-- No direct writes to vehicles; no new grants on vehicles or storage objects.
BEGIN;
SET LOCAL lock_timeout='10s';
DO $guard$ BEGIN
 IF to_regprocedure('public.cr_save_submitted_revision(uuid,bigint,jsonb,jsonb,jsonb,jsonb,uuid[])') IS NULL OR
    to_regprocedure('public.cr_revision_legacy_sql(text,jsonb)') IS NULL OR
    to_regprocedure('public.cr_can_edit_submitted_center(bigint)') IS NULL OR
    to_regprocedure('public.cr_center10_can_read(bigint)') IS NULL THEN
   RAISE EXCEPTION 'Install existing CCTV case workflow and central-read migrations first';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.cctv_request_cases'::regclass AND relrowsecurity) THEN
   RAISE EXCEPTION 'Case RLS must be enabled';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.vehicles'::regclass AND relrowsecurity) THEN
   RAISE EXCEPTION 'Vehicle RLS must be enabled';
 END IF;
END $guard$;
ALTER TABLE public.cctv_request_cases ADD COLUMN IF NOT EXISTS cr_lpr_review jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.cctv_request_cases.cr_lpr_review IS 'Per-case LPR target information snapshot, manually verified checks and action plan; existing case access applies';

-- Validate and canonicalize; never infer confirmation from imported vehicle data.
CREATE OR REPLACE FUNCTION public.cr_validate_lpr_review(p_review jsonb,p_subtype text,p_event_type text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $fn$
DECLARE result jsonb:='{}'::jsonb; k text; v jsonb; g text; statuses jsonb; item text;
BEGIN
 IF p_subtype IS DISTINCT FROM 'LPR' OR p_event_type IS DISTINCT FROM '4' THEN RETURN '{}'::jsonb; END IF;
 IF jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR octet_length(p_review::text)>80000 THEN
  RAISE EXCEPTION 'Invalid LPR review payload';
 END IF;
 FOREACH k IN ARRAY ARRAY['warrant_category','tracking_code','vehicle_description','target_name','watch_level','response_plan','blacklist_status','source_id','note'] LOOP
  v:=p_review->k;
  IF v IS NOT NULL AND jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid review field: %',k; END IF;
  item:=COALESCE(p_review->>k,'');
  IF length(item)>(CASE WHEN k='source_id' THEN 100 ELSE 2000 END) THEN RAISE EXCEPTION 'Review field too long: %',k; END IF;
  result:=result||jsonb_build_object(k,item);
 END LOOP;
 FOREACH g IN ARRAY ARRAY['checks','actions'] LOOP
  IF p_review ? g AND jsonb_typeof(p_review->g) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid review status group'; END IF;
  statuses:='{}'::jsonb;
  FOREACH k IN ARRAY (CASE WHEN g='checks' THEN ARRAY['plate','type','warrant','tracking','vehicle','target'] ELSE ARRAY['report','send','arrange'] END) LOOP
   item:=COALESCE(p_review->g->>k,'pending');
   IF (g='checks' AND item NOT IN ('pending','confirmed','mismatch','na')) OR
      (g='actions' AND item NOT IN ('pending','done','na')) THEN RAISE EXCEPTION 'Invalid review status: %',k; END IF;
   statuses:=statuses||jsonb_build_object(k,item);
  END LOOP;
  result:=result||jsonb_build_object(g,statuses);
 END LOOP;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.cr_validate_lpr_review(jsonb,text,text) FROM PUBLIC,anon,authenticated;

-- Transactional draft save: reuse original typed, validated RPCs (no weakened permissions).
CREATE OR REPLACE FUNCTION public.cr_save_draft_with_lpr_review(p_payload jsonb,p_lpa jsonb,p_officer_ids jsonb,p_review jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE cid uuid; centerid bigint; c public.cctv_request_cases%ROWTYPE; args jsonb; res text; v_review jsonb;
BEGIN
 IF auth.uid() IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR jsonb_typeof(p_lpa) IS DISTINCT FROM 'object' OR jsonb_typeof(p_officer_ids) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid draft payload'; END IF;
 IF jsonb_array_length(p_officer_ids)>1 THEN RAISE EXCEPTION 'Invalid officer list'; END IF;
 cid:=(p_payload->>'p_case_id')::uuid; centerid:=(p_payload->>'p_center_id')::bigint;
 IF NOT public.cr_can_edit_submitted_center(centerid) THEN RAISE EXCEPTION 'No permission to edit this center' USING ERRCODE='42501'; END IF;
 IF cid IS NOT NULL THEN
  SELECT * INTO c FROM public.cctv_request_cases WHERE id=cid FOR UPDATE;
  IF NOT FOUND OR c.status<>'draft' OR c.center_id IS DISTINCT FROM centerid THEN RAISE EXCEPTION 'Draft not found or permission denied' USING ERRCODE='42501'; END IF;
 END IF;
 v_review:=public.cr_validate_lpr_review(p_review,p_lpa->>'p_subtype',p_payload->>'p_event_type_code');
 EXECUTE public.cr_revision_legacy_sql('cctv_request_save_draft_manual',p_payload) INTO res USING p_payload;
 IF res IS NULL OR (cid IS NOT NULL AND res<>cid::text) THEN RAISE EXCEPTION 'Unexpected draft result'; END IF;
 cid:=res::uuid;
 args:=p_lpa||jsonb_build_object('p_case_id',cid);
 EXECUTE public.cr_revision_legacy_sql('cctv_request_save_lpa_ai',args) INTO res USING args;
 args:=jsonb_build_object('p_case_id',cid,'p_officer_ids',p_officer_ids);
 EXECUTE public.cr_revision_legacy_sql('cctv_request_set_case_officers',args) INTO res USING args;
 UPDATE public.cctv_request_cases SET cr_lpr_review=v_review WHERE id=cid AND center_id=centerid AND status='draft';
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft metadata save failed'; END IF;
 RETURN cid;
END $fn$;
REVOKE ALL ON FUNCTION public.cr_save_draft_with_lpr_review(jsonb,jsonb,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_save_draft_with_lpr_review(jsonb,jsonb,jsonb,jsonb) TO authenticated;

-- Submitted save: existing revision procedure keeps submission time, enforces revision
-- and validates staged evidence. Store new metadata and complete audit in SAME transaction.
CREATE OR REPLACE FUNCTION public.cr_save_revision_with_lpr_review(p_case_id uuid,p_expected_revision bigint,p_payload jsonb,p_lpa jsonb,p_officer_ids jsonb,p_uploads jsonb,p_remove_ids uuid[],p_review jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE c public.cctv_request_cases%ROWTYPE; v_review jsonb; result jsonb; after_snapshot jsonb;
BEGIN
 SELECT * INTO c FROM public.cctv_request_cases WHERE id=p_case_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'submitted' OR NOT public.cr_can_edit_submitted_center(c.center_id) THEN RAISE EXCEPTION 'No permission to edit this case' USING ERRCODE='42501'; END IF;
 IF c.cr_edit_revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Case changed; reopen before editing'; END IF;
 v_review:=public.cr_validate_lpr_review(p_review,p_lpa->>'p_subtype',p_payload->>'p_event_type_code');
 result:=public.cr_save_submitted_revision(p_case_id,p_expected_revision,p_payload,p_lpa,p_officer_ids,p_uploads,p_remove_ids);
 UPDATE public.cctv_request_cases SET cr_lpr_review=v_review WHERE id=p_case_id AND center_id=c.center_id AND status='submitted' AND cr_edit_revision=p_expected_revision+1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Submitted metadata save failed'; END IF;
 after_snapshot:=public.cr_revision_snapshot(p_case_id);
 UPDATE public.cr_case_revision_log SET after_data=after_snapshot WHERE case_id=p_case_id AND revision=p_expected_revision+1 AND actor_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Revision audit missing'; END IF;
 RETURN jsonb_set(result,'{case}',after_snapshot->'case');
END $fn$;
REVOKE ALL ON FUNCTION public.cr_save_revision_with_lpr_review(uuid,bigint,jsonb,jsonb,jsonb,jsonb,uuid[],jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_save_revision_with_lpr_review(uuid,bigint,jsonb,jsonb,jsonb,jsonb,uuid[],jsonb) TO authenticated;

DO $test$ DECLARE v jsonb; BEGIN
 v:=public.cr_validate_lpr_review('{}'::jsonb,'LPR','4');
 IF v->'checks'->>'plate' IS DISTINCT FROM 'pending' OR v->'actions'->>'send' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Review defaults failed'; END IF;
 IF public.cr_validate_lpr_review(v,'FACE ID','4')<>'{}'::jsonb THEN RAISE EXCEPTION 'Non-LPR guard failed'; END IF;
 BEGIN
  PERFORM public.cr_validate_lpr_review('{"checks":{"plate":"invalid"}}'::jsonb,'LPR','4');
  RAISE EXCEPTION 'Invalid status was accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
 END;
END $test$;
NOTIFY pgrst,'reload schema';
COMMIT;
