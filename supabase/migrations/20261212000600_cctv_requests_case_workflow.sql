-- CCTV REQUESTS: transactional submitted-case revision, selected-image sharing.
-- Run as database owner. Existing draft RPCs and the original bucket stay private.
BEGIN;
SET LOCAL lock_timeout='10s';
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='cctv-request-assets' AND public=false) THEN RAISE EXCEPTION 'Original evidence bucket must exist and remain private'; END IF;
 IF to_regprocedure('public.cr_center10_can_read(bigint)') IS NULL THEN RAISE EXCEPTION 'Install the central read migration first'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity) THEN RAISE EXCEPTION 'Storage RLS must be enabled'; END IF;
END $$;
ALTER TABLE public.cctv_request_cases
  ADD COLUMN IF NOT EXISTS cr_edit_revision bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cr_last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS cr_last_edited_by uuid;

CREATE TABLE IF NOT EXISTS public.cr_case_revision_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id uuid NOT NULL, center_id bigint NOT NULL, revision bigint NOT NULL,
  actor_id uuid NOT NULL, edited_at timestamptz NOT NULL DEFAULT now(),
  before_data jsonb NOT NULL, after_data jsonb NOT NULL,
  UNIQUE(case_id,revision)
);
ALTER TABLE public.cr_case_revision_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cr_case_revision_log FROM PUBLIC,anon,authenticated;
-- Audit data is available to the database administrator, not ordinary API clients.
CREATE TABLE IF NOT EXISTS public.cr_edit_upload_reservations (
  path text PRIMARY KEY, case_id uuid NOT NULL, actor_id uuid NOT NULL,
  revision bigint NOT NULL, purpose text NOT NULL CHECK(purpose IN ('upload','cleanup')),
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.cr_edit_upload_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cr_edit_upload_reservations FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.cr_can_edit_submitted_center(p_center bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT COALESCE(p_center=ANY(ARRAY[1,2,4,7,8,9]::bigint[]) AND
   public.cctv_request_allow_center(p_center) AND EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE AND
    (p.role::text IN ('admin','supervisor') OR
      (p.role::text IN ('center','operator') AND p.center_id=p_center))),false);
$$;
REVOKE ALL ON FUNCTION public.cr_can_edit_submitted_center(bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_can_edit_submitted_center(bigint) TO authenticated;

-- Build a typed, positional call using the existing function's input names and types.
-- Only the six existing RPCs are allowed. This helper is never exposed to API roles.
CREATE OR REPLACE FUNCTION public.cr_revision_legacy_sql(p_name text,p_args jsonb)
RETURNS text LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r record; candidate record; n int:=0; i int; k text; typ text; expr text; args text[]:=ARRAY[]::text[];
BEGIN
 IF p_name NOT IN ('cctv_request_save_draft_manual','cctv_request_save_lpa_ai',
 'cctv_request_set_case_officers','cctv_request_register_file','cctv_request_unregister_file',
 'cctv_request_submit_case_manual') OR jsonb_typeof(p_args) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Invalid legacy RPC';
 END IF;
 FOR candidate IN SELECT p.* FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace ns ON ns.oid=p.pronamespace
   WHERE ns.nspname='public' AND p.proname=p_name AND p.prokind='f'
 LOOP
   IF candidate.pronargs=(SELECT count(*) FROM jsonb_object_keys(p_args)) AND
      candidate.proargnames IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM generate_series(1,candidate.pronargs::int) g(i)
        WHERE NOT (p_args ? candidate.proargnames[g.i])) THEN
      r:=candidate; n:=n+1;
   END IF;
 END LOOP;
 IF n<>1 THEN RAISE EXCEPTION 'Expected exactly one matching RPC signature: %, found %',p_name,n; END IF;
 FOR i IN 1..r.pronargs LOOP
   k:=r.proargnames[i]; typ:=pg_catalog.format_type(r.proargtypes[i-1],NULL);
   IF right(typ,2)='[]' THEN
     expr:=format('ARRAY(SELECT jsonb_array_elements_text($1->%L))::%s',k,typ);
   ELSE
     expr:=format('($1->>%L)::%s',k,typ);
   END IF;
   args:=array_append(args,expr);
 END LOOP;
 RETURN format('SELECT public.%I(%s)::text',p_name,array_to_string(args,','));
END; $$;
REVOKE ALL ON FUNCTION public.cr_revision_legacy_sql(text,jsonb) FROM PUBLIC,anon,authenticated;

-- Validate the live RPC signatures during installation, without calling or editing them.
DO $$ BEGIN
 PERFORM public.cr_revision_legacy_sql('cctv_request_save_draft_manual',
 '{"p_case_reference":null,"p_case_id":null,"p_center_id":null,"p_report_date":null,"p_shift":null,"p_network_type":null,"p_camera_ip":null,"p_record_date":null,"p_record_time":null,"p_operator_name":null,"p_event_type_code":null,"p_alarm_source":null,"p_event_date":null,"p_event_time":null,"p_event_description":null,"p_national_cctv_unit":null}'::jsonb);
 PERFORM public.cr_revision_legacy_sql('cctv_request_save_lpa_ai',
 '{"p_case_id":null,"p_subtype":null,"p_plate_letters":null,"p_plate_number":null,"p_plate_province":null,"p_plate_image_id":null,"p_face_image_id":null,"p_overview_image_id":null}'::jsonb);
 PERFORM public.cr_revision_legacy_sql('cctv_request_set_case_officers','{"p_case_id":null,"p_officer_ids":[]}'::jsonb);
 PERFORM public.cr_revision_legacy_sql('cctv_request_register_file','{"p_case_id":null,"p_storage_path":null,"p_file_type":null,"p_file_name":null}'::jsonb);
 PERFORM public.cr_revision_legacy_sql('cctv_request_unregister_file','{"p_file_id":null}'::jsonb);
 PERFORM public.cr_revision_legacy_sql('cctv_request_submit_case_manual','{"p_case_id":null}'::jsonb);
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.cctv_request_cases'::regclass AND attname='submitted_at' AND NOT attisdropped) THEN RAISE EXCEPTION 'Missing submitted_at'; END IF;
END $$;

-- Upload reservations are scoped to one actor, one case, one revision and exact new paths.
CREATE OR REPLACE FUNCTION public.cr_reserve_revision_uploads(p_case_id uuid,p_expected_revision bigint,p_paths text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.cctv_request_cases%ROWTYPE; path_item text;
BEGIN
 SELECT * INTO c FROM public.cctv_request_cases WHERE id=p_case_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'submitted' OR NOT public.cr_can_edit_submitted_center(c.center_id) THEN RAISE EXCEPTION 'No permission to edit this submitted case' USING ERRCODE='42501'; END IF;
 IF c.cr_edit_revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Case changed; reopen it before editing'; END IF;
 IF p_paths IS NULL OR cardinality(p_paths)>200 THEN RAISE EXCEPTION 'Invalid upload list'; END IF;
 FOREACH path_item IN ARRAY p_paths LOOP
  IF path_item IS NULL OR split_part(path_item,'/',1)<>p_case_id::text OR
     path_item !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}(\.[a-z0-9]{1,8})?$' OR
     EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='cctv-request-assets' AND name=path_item) OR
     EXISTS(SELECT 1 FROM public.cctv_request_files WHERE storage_path=path_item) THEN RAISE EXCEPTION 'Invalid or existing upload path'; END IF;
  INSERT INTO public.cr_edit_upload_reservations(path,case_id,actor_id,revision,purpose,expires_at)
   VALUES(path_item,p_case_id,auth.uid(),p_expected_revision,'upload',now()+interval '24 hours');
 END LOOP;
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.cr_reserve_revision_uploads(uuid,bigint,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_reserve_revision_uploads(uuid,bigint,text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.cr_revision_storage_allowed(p_path text,p_upload boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.cr_edit_upload_reservations r
 JOIN public.cctv_request_cases c ON c.id=r.case_id
 WHERE r.path=p_path AND r.actor_id=auth.uid() AND r.expires_at>now()
 AND c.status='submitted' AND public.cr_can_edit_submitted_center(c.center_id)
 AND (NOT p_upload OR (r.purpose='upload' AND c.cr_edit_revision=r.revision))
 AND NOT EXISTS(SELECT 1 FROM public.cctv_request_files f WHERE f.storage_path=p_path));
$$;
REVOKE ALL ON FUNCTION public.cr_revision_storage_allowed(text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_revision_storage_allowed(text,boolean) TO authenticated;
DROP POLICY IF EXISTS cr_rev_asset_insert ON storage.objects;
CREATE POLICY cr_rev_asset_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='cctv-request-assets' AND public.cr_revision_storage_allowed(name,true));
DROP POLICY IF EXISTS cr_rev_asset_select ON storage.objects;
CREATE POLICY cr_rev_asset_select ON storage.objects FOR SELECT TO authenticated USING(bucket_id='cctv-request-assets' AND public.cr_revision_storage_allowed(name,false));
DROP POLICY IF EXISTS cr_rev_asset_update ON storage.objects;
CREATE POLICY cr_rev_asset_update ON storage.objects FOR UPDATE TO authenticated USING(bucket_id='cctv-request-assets' AND public.cr_revision_storage_allowed(name,true)) WITH CHECK(bucket_id='cctv-request-assets' AND public.cr_revision_storage_allowed(name,true));
DROP POLICY IF EXISTS cr_rev_asset_delete ON storage.objects;
CREATE POLICY cr_rev_asset_delete ON storage.objects FOR DELETE TO authenticated USING(bucket_id='cctv-request-assets' AND public.cr_revision_storage_allowed(name,false));

CREATE OR REPLACE FUNCTION public.cr_is_registered_submitted_asset(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.cctv_request_files f JOIN public.cctv_request_cases c ON c.id=f.case_id
 WHERE f.storage_path=p_path AND c.status='submitted');
$$;
REVOKE ALL ON FUNCTION public.cr_is_registered_submitted_asset(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_is_registered_submitted_asset(text) TO authenticated;
DROP POLICY IF EXISTS cr_rev_protect_registered_delete ON storage.objects;
CREATE POLICY cr_rev_protect_registered_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id<>'cctv-request-assets' OR NOT public.cr_is_registered_submitted_asset(name));
DROP POLICY IF EXISTS cr_rev_protect_registered_update ON storage.objects;
CREATE POLICY cr_rev_protect_registered_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'cctv-request-assets' OR NOT public.cr_is_registered_submitted_asset(name))
 WITH CHECK(bucket_id<>'cctv-request-assets' OR NOT public.cr_is_registered_submitted_asset(name));

CREATE OR REPLACE FUNCTION public.cr_revision_snapshot(p_case_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('case',(SELECT to_jsonb(c) FROM public.cctv_request_cases c WHERE c.id=p_case_id),
 'officers',COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.officer_id) FROM public.cctv_request_case_officers o WHERE o.case_id=p_case_id),'[]'::jsonb),
 'lpa',(SELECT to_jsonb(d) FROM public.cctv_request_lpa_ai_details d WHERE d.case_id=p_case_id),
 'files',COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM public.cctv_request_files f WHERE f.case_id=p_case_id),'[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.cr_revision_snapshot(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.cr_save_submitted_revision(p_case_id uuid,p_expected_revision bigint,
 p_payload jsonb,p_lpa jsonb,p_officer_ids jsonb,p_uploads jsonb,p_remove_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.cctv_request_cases%ROWTYPE; f public.cctv_request_files%ROWTYPE;
 before_snapshot jsonb; after_snapshot jsonb; u jsonb; args jsonb; file_id uuid; actual_id uuid;
 path_item text; result_text text; cleanup_paths text[]:=ARRAY[]::text[]; map_ids jsonb:='{}'::jsonb;
 k text; restore_columns text; actor uuid:=auth.uid();
BEGIN
 SELECT * INTO c FROM public.cctv_request_cases WHERE id=p_case_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'submitted' OR NOT public.cr_can_edit_submitted_center(c.center_id) THEN RAISE EXCEPTION 'No permission to edit this submitted case' USING ERRCODE='42501'; END IF;
 IF c.cr_edit_revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Case changed; reopen it before editing'; END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR jsonb_typeof(p_lpa) IS DISTINCT FROM 'object'
 OR jsonb_typeof(p_officer_ids) IS DISTINCT FROM 'array' OR jsonb_array_length(p_officer_ids)>1
 OR jsonb_typeof(p_uploads) IS DISTINCT FROM 'array' OR jsonb_array_length(p_uploads)>200
 OR p_remove_ids IS NULL OR cardinality(p_remove_ids)>1000 THEN RAISE EXCEPTION 'Invalid revision payload'; END IF;
 before_snapshot:=public.cr_revision_snapshot(p_case_id);
 -- The old validated draft RPCs run inside THIS transaction only. No client or other
 -- transaction sees a draft state; a failure rolls back the entire database change.
 UPDATE public.cctv_request_cases SET status='draft' WHERE id=p_case_id;
 FOREACH file_id IN ARRAY p_remove_ids LOOP
  SELECT * INTO f FROM public.cctv_request_files WHERE id=file_id AND case_id=p_case_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Evidence is missing or belongs to another case'; END IF;
  args:=jsonb_build_object('p_file_id',file_id);
  EXECUTE public.cr_revision_legacy_sql('cctv_request_unregister_file',args) INTO result_text USING args;
  IF EXISTS(SELECT 1 FROM public.cctv_request_files WHERE id=file_id) THEN RAISE EXCEPTION 'Unregister failed'; END IF;
  cleanup_paths:=array_append(cleanup_paths,f.storage_path);
  INSERT INTO public.cr_edit_upload_reservations(path,case_id,actor_id,revision,purpose,expires_at)
    VALUES(f.storage_path,p_case_id,actor,p_expected_revision,'cleanup',now()+interval '24 hours')
    ON CONFLICT(path) DO UPDATE SET actor_id=EXCLUDED.actor_id,revision=EXCLUDED.revision,purpose='cleanup',expires_at=EXCLUDED.expires_at;
 END LOOP;
 FOR u IN SELECT value FROM jsonb_array_elements(p_uploads) LOOP
  path_item:=u->>'path';
  IF (u->>'temp_id') IS NULL OR map_ids ? (u->>'temp_id') OR NOT EXISTS (
   SELECT 1 FROM public.cr_edit_upload_reservations r WHERE r.path=path_item AND r.case_id=p_case_id AND r.actor_id=actor
   AND r.revision=p_expected_revision AND r.purpose='upload' AND r.expires_at>now()) THEN RAISE EXCEPTION 'Missing or invalid upload reservation'; END IF;
  args:=jsonb_build_object('p_case_id',p_case_id,'p_storage_path',path_item,'p_file_type',u->>'type','p_file_name',u->>'name');
  EXECUTE public.cr_revision_legacy_sql('cctv_request_register_file',args) INTO result_text USING args;
  SELECT id INTO STRICT actual_id FROM public.cctv_request_files WHERE case_id=p_case_id AND storage_path=path_item;
  map_ids:=map_ids||jsonb_build_object(u->>'temp_id',actual_id);
  DELETE FROM public.cr_edit_upload_reservations WHERE path=path_item;
 END LOOP;
 args:=p_payload||jsonb_build_object('p_case_id',p_case_id,'p_center_id',c.center_id);
 EXECUTE public.cr_revision_legacy_sql('cctv_request_save_draft_manual',args) INTO result_text USING args;
 IF result_text IS DISTINCT FROM p_case_id::text THEN RAISE EXCEPTION 'Existing case was not updated'; END IF;
 args:=p_lpa||jsonb_build_object('p_case_id',p_case_id);
 FOREACH k IN ARRAY ARRAY['p_plate_image_id','p_face_image_id','p_overview_image_id'] LOOP
  IF map_ids ? COALESCE(args->>k,'') THEN args:=args||jsonb_build_object(k,map_ids->(args->>k)); END IF;
 END LOOP;
 EXECUTE public.cr_revision_legacy_sql('cctv_request_save_lpa_ai',args) INTO result_text USING args;
 args:=jsonb_build_object('p_case_id',p_case_id,'p_officer_ids',p_officer_ids);
 EXECUTE public.cr_revision_legacy_sql('cctv_request_set_case_officers',args) INTO result_text USING args;
 args:=jsonb_build_object('p_case_id',p_case_id);
 EXECUTE public.cr_revision_legacy_sql('cctv_request_submit_case_manual',args) INTO result_text USING args;
 -- Preserve original submission timestamp and any other submitted_* metadata.
 SELECT string_agg(format('%I=(jsonb_populate_record(NULL::public.cctv_request_cases,$1)).%I',attname,attname),',') INTO restore_columns
 FROM pg_attribute WHERE attrelid='public.cctv_request_cases'::regclass AND attnum>0 AND NOT attisdropped AND attgenerated=''
 AND (attname='submitted_at' OR attname LIKE 'submitted\_%' ESCAPE '\');
 IF restore_columns IS NULL THEN RAISE EXCEPTION 'Missing original submission metadata'; END IF;
 EXECUTE 'UPDATE public.cctv_request_cases SET '||restore_columns||',cr_edit_revision=$2,cr_last_edited_at=now(),cr_last_edited_by=$3 WHERE id=$4 AND status=''submitted'' AND center_id=$5'
 USING to_jsonb(c),p_expected_revision+1,actor,p_case_id,c.center_id;
 IF NOT EXISTS(SELECT 1 FROM public.cctv_request_cases WHERE id=p_case_id AND status='submitted' AND center_id=c.center_id AND cr_edit_revision=p_expected_revision+1 AND submitted_at IS NOT DISTINCT FROM c.submitted_at) THEN RAISE EXCEPTION 'Final submitted state or original timestamp not preserved'; END IF;
 after_snapshot:=public.cr_revision_snapshot(p_case_id);
 INSERT INTO public.cr_case_revision_log(case_id,center_id,revision,actor_id,before_data,after_data)
 VALUES(p_case_id,c.center_id,p_expected_revision+1,actor,before_snapshot,after_snapshot);
 RETURN jsonb_build_object('case',after_snapshot->'case','files',after_snapshot->'files','lpa',after_snapshot->'lpa','cleanup_paths',to_jsonb(cleanup_paths));
END; $$;
REVOKE ALL ON FUNCTION public.cr_save_submitted_revision(uuid,bigint,jsonb,jsonb,jsonb,jsonb,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_save_submitted_revision(uuid,bigint,jsonb,jsonb,jsonb,jsonb,uuid[]) TO authenticated;

-- Private JPEG derivatives for LINE. No anonymous bucket access and no service key in JS.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('cctv-request-line-previews','cctv-request-line-previews',false,2097152,ARRAY['image/jpeg']::text[])
 ON CONFLICT(id) DO NOTHING;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='cctv-request-line-previews' AND public=false AND file_size_limit=2097152 AND allowed_mime_types=ARRAY['image/jpeg']::text[]) THEN RAISE EXCEPTION 'Unexpected LINE preview bucket configuration'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.cr_line_preview_allowed(p_path text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_case uuid; v_file uuid;
BEGIN
 IF auth.uid() IS NULL OR split_part(p_path,'/',1) IS DISTINCT FROM auth.uid()::text OR
 p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' THEN RETURN false; END IF;
 v_case:=split_part(p_path,'/',2)::uuid; v_file:=split_part(p_path,'/',3)::uuid;
 RETURN EXISTS(SELECT 1 FROM public.cctv_request_cases c JOIN public.cctv_request_files f ON f.case_id=c.id
 WHERE c.id=v_case AND f.id=v_file AND f.file_type IN ('image','lpr_report') AND c.status IN ('draft','submitted')
 AND (public.cr_can_edit_submitted_center(c.center_id) OR public.cr_center10_can_read(c.center_id)));
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END; $$;
REVOKE ALL ON FUNCTION public.cr_line_preview_allowed(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_line_preview_allowed(text) TO authenticated;
DROP POLICY IF EXISTS cr_line_preview_insert ON storage.objects;
CREATE POLICY cr_line_preview_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='cctv-request-line-previews' AND public.cr_line_preview_allowed(name));
DROP POLICY IF EXISTS cr_line_preview_read ON storage.objects;
CREATE POLICY cr_line_preview_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='cctv-request-line-previews' AND public.cr_line_preview_allowed(name));
DROP POLICY IF EXISTS cr_line_preview_delete ON storage.objects;
CREATE POLICY cr_line_preview_delete ON storage.objects FOR DELETE TO authenticated USING(bucket_id='cctv-request-line-previews' AND public.cr_line_preview_allowed(name));
-- Restrictive policies ensure any generic existing Storage policy cannot make these previews public or mutable.
DROP POLICY IF EXISTS cr_line_preview_read_scope ON storage.objects;
CREATE POLICY cr_line_preview_read_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO public USING(bucket_id<>'cctv-request-line-previews' OR public.cr_line_preview_allowed(name));
DROP POLICY IF EXISTS cr_line_preview_insert_scope ON storage.objects;
CREATE POLICY cr_line_preview_insert_scope ON storage.objects AS RESTRICTIVE FOR INSERT TO public WITH CHECK(bucket_id<>'cctv-request-line-previews' OR public.cr_line_preview_allowed(name));
DROP POLICY IF EXISTS cr_line_preview_update_scope ON storage.objects;
CREATE POLICY cr_line_preview_update_scope ON storage.objects AS RESTRICTIVE FOR UPDATE TO public USING(bucket_id<>'cctv-request-line-previews') WITH CHECK(bucket_id<>'cctv-request-line-previews');
DROP POLICY IF EXISTS cr_line_preview_delete_scope ON storage.objects;
CREATE POLICY cr_line_preview_delete_scope ON storage.objects AS RESTRICTIVE FOR DELETE TO public USING(bucket_id<>'cctv-request-line-previews' OR public.cr_line_preview_allowed(name));
-- Anonymous roles must be able to evaluate the restrictive predicate, which always returns false without auth.uid().
GRANT EXECUTE ON FUNCTION public.cr_line_preview_allowed(text) TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;
