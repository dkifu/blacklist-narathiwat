-- CCTV_REQUEST_EXPORT_LOCATION_V1: run as DB owner BEFORE deploying frontend.
-- NULL means automatic (camera_name); non-null is an explicit per-case override.
BEGIN;
SET LOCAL lock_timeout='10s';
DO $guard$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid='public.cctv_request_cases'::regclass AND relrowsecurity) THEN
  RAISE EXCEPTION 'Case RLS must remain enabled';
 END IF;
 IF to_regprocedure('public.cr_save_draft_with_lpr_review(jsonb,jsonb,jsonb,jsonb)') IS NULL
 OR to_regprocedure('public.cr_save_submitted_section(uuid,bigint,text,jsonb,jsonb,jsonb,jsonb,uuid[],jsonb)') IS NULL
 OR to_regprocedure('public.cr_can_edit_submitted_center(bigint)') IS NULL
 OR to_regprocedure('public.cr_revision_snapshot(uuid)') IS NULL
 OR to_regclass('public.cr_case_revision_log') IS NULL THEN
  RAISE EXCEPTION 'Missing expected CCTV workflow RPC signature; inspect live functions before proceeding';
 END IF;
END $guard$;
ALTER TABLE public.cctv_request_cases ADD COLUMN IF NOT EXISTS event_location text;
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.cctv_request_cases'::regclass
   AND attname='event_location' AND atttypid='text'::regtype AND NOT attnotnull AND NOT attisdropped) THEN
  RAISE EXCEPTION 'event_location exists with incompatible type or nullability';
 END IF;
END $guard$;
COMMENT ON COLUMN public.cctv_request_cases.event_location IS 'Manual location override. NULL = use historical camera_name; empty string = intentionally blank.';

CREATE OR REPLACE FUNCTION public.cr_save_draft_with_location(
 p_payload jsonb,p_lpa jsonb,p_officer_ids jsonb,p_review jsonb,p_event_location text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE cid uuid; centerid bigint;
BEGIN
 IF auth.uid() IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid draft payload'; END IF;
 centerid:=(p_payload->>'p_center_id')::bigint;
 IF NOT COALESCE(public.cr_can_edit_submitted_center(centerid),false) THEN
  RAISE EXCEPTION 'No permission to edit this center' USING ERRCODE='42501';
 END IF;
 IF char_length(p_event_location)>500 THEN RAISE EXCEPTION 'Location exceeds 500 characters'; END IF;
 cid:=public.cr_save_draft_with_lpr_review(p_payload,p_lpa,p_officer_ids,p_review);
 IF cid IS NULL THEN RAISE EXCEPTION 'Draft save returned no case ID'; END IF;
 UPDATE public.cctv_request_cases SET event_location=p_event_location
 WHERE id=cid AND center_id=centerid AND status='draft';
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft location save failed'; END IF;
 RETURN cid;
END $fn$;
REVOKE ALL ON FUNCTION public.cr_save_draft_with_location(jsonb,jsonb,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cr_save_draft_with_location(jsonb,jsonb,jsonb,jsonb,text) TO authenticated;

-- Only incident edits use the new wrapper; all other sections stay on the original RPC.
CREATE OR REPLACE FUNCTION public.cr_save_incident_with_location(
 p_case_id uuid,p_expected_revision bigint,p_section text,p_payload jsonb,p_lpa jsonb,
 p_officer_ids jsonb,p_uploads jsonb,p_remove_ids uuid[],p_review jsonb,p_event_location text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE c public.cctv_request_cases%ROWTYPE; result jsonb; after_snapshot jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_section IS DISTINCT FROM 'incident' OR p_expected_revision IS NULL THEN
  RAISE EXCEPTION 'Invalid incident revision';
 END IF;
 IF char_length(p_event_location)>500 THEN RAISE EXCEPTION 'Location exceeds 500 characters'; END IF;
 SELECT * INTO c FROM public.cctv_request_cases WHERE id=p_case_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'submitted' OR NOT COALESCE(public.cr_can_edit_submitted_center(c.center_id),false) THEN
  RAISE EXCEPTION 'No permission to edit this incident' USING ERRCODE='42501';
 END IF;
 IF c.cr_edit_revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Case changed; reopen it before editing'; END IF;
 result:=public.cr_save_submitted_section(p_case_id,p_expected_revision,p_section,p_payload,p_lpa,p_officer_ids,p_uploads,p_remove_ids,p_review);
 IF result->>'section' IS DISTINCT FROM 'incident' OR result->'case'->>'id' IS DISTINCT FROM p_case_id::text THEN
  RAISE EXCEPTION 'Unexpected incident revision result';
 END IF;
 UPDATE public.cctv_request_cases SET event_location=p_event_location
 WHERE id=p_case_id AND center_id=c.center_id AND status='submitted' AND cr_edit_revision=p_expected_revision+1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Incident location save failed'; END IF;
 after_snapshot:=public.cr_revision_snapshot(p_case_id);
 UPDATE public.cr_case_revision_log SET after_data=after_snapshot
 WHERE case_id=p_case_id AND revision=p_expected_revision+1 AND actor_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Revision audit missing'; END IF;
 RETURN jsonb_set(result,'{case}',after_snapshot->'case');
END $fn$;
REVOKE ALL ON FUNCTION public.cr_save_incident_with_location(uuid,bigint,text,jsonb,jsonb,jsonb,jsonb,uuid[],jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cr_save_incident_with_location(uuid,bigint,text,jsonb,jsonb,jsonb,jsonb,uuid[],jsonb,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
