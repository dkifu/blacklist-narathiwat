-- CCTV request deletion: metadata transaction first; Storage API cleanup afterwards.
-- Does NOT modify submission/PDF validation or evidence editing permissions.
BEGIN;
SET LOCAL lock_timeout='10s';
DO $guard$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.cctv_request_cases'::regclass AND relrowsecurity) THEN
  RAISE EXCEPTION 'Case RLS must be enabled'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity) THEN
  RAISE EXCEPTION 'Storage RLS must be enabled'; END IF;
 IF to_regprocedure('public.cr_revision_snapshot(uuid)') IS NULL OR to_regprocedure('public.cr_line_preview_allowed(text)') IS NULL THEN
  RAISE EXCEPTION 'Install existing case workflow migrations first'; END IF;
 IF EXISTS (SELECT 1 FROM storage.buckets WHERE id IN ('cctv-request-assets','cctv-request-line-previews') AND public) OR
    (SELECT count(*) FROM storage.buckets WHERE id IN ('cctv-request-assets','cctv-request-line-previews'))<>2 THEN
  RAISE EXCEPTION 'Expected two private CCTV buckets'; END IF;
 -- Known audit FK is explicitly handled; any other non-cascading FK will safely abort the delete.
END $guard$;

CREATE TABLE IF NOT EXISTS public.cr_deleted_case_log (
 case_id uuid PRIMARY KEY, center_id bigint NOT NULL, deleted_by uuid NOT NULL,
 deleted_at timestamptz NOT NULL DEFAULT now(), snapshot jsonb NOT NULL, original_audit jsonb NOT NULL
);
ALTER TABLE public.cr_deleted_case_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cr_deleted_case_log FROM PUBLIC,anon,authenticated;
CREATE TABLE IF NOT EXISTS public.cr_deleted_case_cleanup (
 case_id uuid NOT NULL REFERENCES public.cr_deleted_case_log(case_id),
 bucket_id text NOT NULL CHECK(bucket_id IN ('cctv-request-assets','cctv-request-line-previews')),
 storage_path text NOT NULL, PRIMARY KEY(bucket_id,storage_path)
);
CREATE INDEX IF NOT EXISTS cr_deleted_case_cleanup_case_idx ON public.cr_deleted_case_cleanup(case_id);
ALTER TABLE public.cr_deleted_case_cleanup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cr_deleted_case_cleanup FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.cr_can_delete_case_center(p_center bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT COALESCE(p_center=ANY(ARRAY[1,2,4,7,8,9]::bigint[]) AND EXISTS(
  SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE AND
  (p.role::text='admin' OR (p.role::text IN ('center','operator') AND p.center_id=p_center))
 ),false);
$$;
REVOKE ALL ON FUNCTION public.cr_can_delete_case_center(bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_can_delete_case_center(bigint) TO authenticated;

-- Force case deletion through the audited SECURITY DEFINER RPC; no direct API DELETE.
DROP POLICY IF EXISTS cr_case_delete_rpc_only ON public.cctv_request_cases;
CREATE POLICY cr_case_delete_rpc_only ON public.cctv_request_cases AS RESTRICTIVE FOR DELETE TO public USING(false);

CREATE OR REPLACE FUNCTION public.cr_delete_case(p_case_id uuid,p_expected_revision bigint,p_expected_status text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.cctv_request_cases%ROWTYPE; v_audit jsonb; v_snapshot jsonb;
BEGIN
 SELECT * INTO c FROM public.cctv_request_cases WHERE id=p_case_id FOR UPDATE;
 IF NOT FOUND OR NOT public.cr_can_delete_case_center(c.center_id) THEN
  RAISE EXCEPTION 'No permission to delete this case' USING ERRCODE='42501'; END IF;
 IF c.cr_edit_revision IS DISTINCT FROM p_expected_revision OR c.status::text IS DISTINCT FROM p_expected_status THEN
  RAISE EXCEPTION 'Case changed; refresh the list before deleting'; END IF;
 -- Never clear image references in a different case as a side effect of deletion.
 IF EXISTS(SELECT 1 FROM public.cctv_request_lpa_ai_details d JOIN public.cctv_request_files f
   ON f.id IN (d.plate_image_id,d.face_image_id,d.overview_image_id)
   WHERE f.case_id=c.id AND d.case_id<>c.id) THEN
  RAISE EXCEPTION 'Evidence is referenced by another case; delete blocked'; END IF;
 v_snapshot:=public.cr_revision_snapshot(c.id);
 IF v_snapshot->'case' IS NULL OR v_snapshot->'case'='null'::jsonb THEN RAISE EXCEPTION 'Case snapshot failed'; END IF;
 SELECT COALESCE(jsonb_agg(to_jsonb(a)),'[]'::jsonb) INTO v_audit FROM public.cctv_request_audit a WHERE a.case_id=c.id;
 INSERT INTO public.cr_deleted_case_log(case_id,center_id,deleted_by,snapshot,original_audit)
 VALUES(c.id,c.center_id,auth.uid(),v_snapshot,v_audit);
 -- Record exact paths, not a broad Storage permission. Include orphan uploads under
 -- the case UUID, and LINE derivatives whose second path segment is this case UUID.
 INSERT INTO public.cr_deleted_case_cleanup(case_id,bucket_id,storage_path)
 SELECT c.id,o.bucket_id,o.name FROM storage.objects o
 WHERE ((o.bucket_id='cctv-request-assets' AND (split_part(o.name,'/',1)=c.id::text OR EXISTS(SELECT 1 FROM public.cctv_request_files f WHERE f.case_id=c.id AND f.storage_bucket=o.bucket_id AND f.storage_path=o.name)))
     OR (o.bucket_id='cctv-request-line-previews' AND split_part(o.name,'/',2)=c.id::text))
 AND NOT EXISTS(SELECT 1 FROM public.cctv_request_files f WHERE f.storage_bucket=o.bucket_id AND f.storage_path=o.name AND f.case_id<>c.id);
 -- The legacy audit table has a non-cascading FK. Copy it above before removing
 -- the FK-bound rows; existing revision log has no case FK and stays intact.
 DELETE FROM public.cctv_request_audit WHERE case_id=c.id;
 DELETE FROM public.cctv_request_cases WHERE id=c.id;
 IF EXISTS(SELECT 1 FROM public.cctv_request_cases WHERE id=c.id) THEN RAISE EXCEPTION 'Case delete failed'; END IF;
 DELETE FROM public.cr_edit_upload_reservations WHERE case_id=c.id;
 RETURN c.id;
END; $$;
REVOKE ALL ON FUNCTION public.cr_delete_case(uuid,bigint,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_delete_case(uuid,bigint,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cr_deleted_asset_allowed(p_bucket text,p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.cr_deleted_case_cleanup q JOIN public.cr_deleted_case_log d USING(case_id)
 WHERE q.bucket_id=p_bucket AND q.storage_path=p_path AND public.cr_can_delete_case_center(d.center_id)
 AND NOT EXISTS(SELECT 1 FROM public.cctv_request_cases c WHERE c.id=q.case_id)
 AND NOT EXISTS(SELECT 1 FROM public.cctv_request_files f WHERE f.storage_bucket=p_bucket AND f.storage_path=p_path));
$$;
REVOKE ALL ON FUNCTION public.cr_deleted_asset_allowed(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_deleted_asset_allowed(text,text) TO authenticated;
DROP POLICY IF EXISTS cr_deleted_assets_read ON storage.objects;
CREATE POLICY cr_deleted_assets_read ON storage.objects FOR SELECT TO authenticated USING(public.cr_deleted_asset_allowed(bucket_id,name));
DROP POLICY IF EXISTS cr_deleted_assets_delete ON storage.objects;
CREATE POLICY cr_deleted_assets_delete ON storage.objects FOR DELETE TO authenticated USING(public.cr_deleted_asset_allowed(bucket_id,name));
-- Only extend the LINE restrictive policies for exact post-delete cleanup paths.
-- Existing normal sharing, insert and update policies are unchanged.
DROP POLICY IF EXISTS cr_line_preview_read_scope ON storage.objects;
CREATE POLICY cr_line_preview_read_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO public
 USING(bucket_id<>'cctv-request-line-previews' OR public.cr_line_preview_allowed(name) OR
 CASE WHEN auth.uid() IS NOT NULL THEN public.cr_deleted_asset_allowed(bucket_id,name) ELSE false END);
DROP POLICY IF EXISTS cr_line_preview_delete_scope ON storage.objects;
CREATE POLICY cr_line_preview_delete_scope ON storage.objects AS RESTRICTIVE FOR DELETE TO public
 USING(bucket_id<>'cctv-request-line-previews' OR public.cr_line_preview_allowed(name) OR
 CASE WHEN auth.uid() IS NOT NULL THEN public.cr_deleted_asset_allowed(bucket_id,name) ELSE false END);
-- The restrictive policies above are evaluated for anon too; the helper returns false
-- with no matching authenticated profile. No anonymous access to the buckets is granted.
GRANT EXECUTE ON FUNCTION public.cr_deleted_asset_allowed(text,text) TO anon;

CREATE OR REPLACE FUNCTION public.cr_deleted_case_pending(p_case_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF p_case_id IS NULL THEN
  SELECT COALESCE(jsonb_agg(x.case_id),'[]'::jsonb) INTO result FROM (
   SELECT DISTINCT q.case_id FROM public.cr_deleted_case_cleanup q JOIN public.cr_deleted_case_log d USING(case_id)
   WHERE public.cr_can_delete_case_center(d.center_id)) x;
 ELSE
  SELECT COALESCE(jsonb_agg(jsonb_build_object('bucket',q.bucket_id,'path',q.storage_path) ORDER BY q.bucket_id,q.storage_path),'[]'::jsonb) INTO result
  FROM public.cr_deleted_case_cleanup q WHERE q.case_id=p_case_id AND public.cr_deleted_asset_allowed(q.bucket_id,q.storage_path);
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.cr_deleted_case_pending(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_deleted_case_pending(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cr_deleted_case_cleanup_confirm(p_case_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_center bigint; v_remaining integer;
BEGIN
 SELECT center_id INTO v_center FROM public.cr_deleted_case_log WHERE case_id=p_case_id;
 IF NOT FOUND OR NOT public.cr_can_delete_case_center(v_center) THEN RAISE EXCEPTION 'No permission to clean this case' USING ERRCODE='42501'; END IF;
 DELETE FROM public.cr_deleted_case_cleanup q WHERE q.case_id=p_case_id
 AND NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id=q.bucket_id AND o.name=q.storage_path);
 SELECT count(*) INTO v_remaining FROM public.cr_deleted_case_cleanup WHERE case_id=p_case_id;
 RETURN v_remaining;
END; $$;
REVOKE ALL ON FUNCTION public.cr_deleted_case_cleanup_confirm(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_deleted_case_cleanup_confirm(uuid) TO authenticated;

-- Read-only permission tests against real active profiles; no case or evidence deleted.
DO $test$
DECLARE p record; cid bigint; expected boolean; actual boolean;
BEGIN
 FOR p IN SELECT id,role,center_id FROM public.profiles WHERE active IS TRUE LOOP
  PERFORM set_config('request.jwt.claim.sub',p.id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p.id,'role','authenticated')::text,true);
  FOREACH cid IN ARRAY ARRAY[1,2,4,7,8,9,10]::bigint[] LOOP
   expected:=COALESCE(cid<>10 AND (p.role::text='admin' OR (p.role::text IN ('center','operator') AND p.center_id=cid)),false);
   actual:=public.cr_can_delete_case_center(cid);
   IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Delete permission test failed: role %, center %, target %',p.role,p.center_id,cid; END IF;
  END LOOP;
 END LOOP;
 RAISE NOTICE 'Delete permission tests passed (admin / own center; no supervisor or center 10)';
END $test$;
NOTIFY pgrst,'reload schema';
COMMIT;
