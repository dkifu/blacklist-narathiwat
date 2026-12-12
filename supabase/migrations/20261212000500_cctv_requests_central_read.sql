-- CCTV_REQUESTS_CENTRAL_READ_V1
-- Only adds SELECT access to the six field centers for active center-10 accounts.
-- No shared write permission helper is altered. No case or evidence is changed.
BEGIN;
CREATE OR REPLACE FUNCTION public.cr_center10_can_read(p_center_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $fn$
  SELECT COALESCE(p_center_id = ANY(ARRAY[1,2,4,7,8,9]::bigint[]) AND EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE
      AND p.role::text='center' AND p.center_id=10
  ), false);
$fn$;
REVOKE ALL ON FUNCTION public.cr_center10_can_read(bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cr_center10_can_read(bigint) TO authenticated;

-- Refuse to add read policies to a table without RLS. Keep all original policies.
DO $guard$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cctv_request_cases','cctv_request_officers','cctv_request_case_officers','cctv_request_files','cctv_request_lpa_ai_details'] LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity) THEN
      RAISE EXCEPTION 'Missing table or RLS disabled: %',t;
    END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='storage' AND c.relname='objects' AND c.relrowsecurity) THEN
    RAISE EXCEPTION 'Storage RLS not enabled';
  END IF;
END $guard$;

DROP POLICY IF EXISTS cr_center10_cases_read ON public.cctv_request_cases;
CREATE POLICY cr_center10_cases_read ON public.cctv_request_cases FOR SELECT TO authenticated
USING (public.cr_center10_can_read(center_id));
DROP POLICY IF EXISTS cr_center10_officers_read ON public.cctv_request_officers;
CREATE POLICY cr_center10_officers_read ON public.cctv_request_officers FOR SELECT TO authenticated
USING (public.cr_center10_can_read(center_id));
DROP POLICY IF EXISTS cr_center10_links_read ON public.cctv_request_case_officers;
CREATE POLICY cr_center10_links_read ON public.cctv_request_case_officers FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.cctv_request_cases c WHERE c.id=case_id AND public.cr_center10_can_read(c.center_id)));
DROP POLICY IF EXISTS cr_center10_files_read ON public.cctv_request_files;
CREATE POLICY cr_center10_files_read ON public.cctv_request_files FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.cctv_request_cases c WHERE c.id=case_id AND public.cr_center10_can_read(c.center_id)));
DROP POLICY IF EXISTS cr_center10_lpa_read ON public.cctv_request_lpa_ai_details;
CREATE POLICY cr_center10_lpa_read ON public.cctv_request_lpa_ai_details FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.cctv_request_cases c WHERE c.id=case_id AND public.cr_center10_can_read(c.center_id)));

-- Only registered evidence belonging to an authorized case (not arbitrary bucket objects).
DROP POLICY IF EXISTS cr_center10_assets_read ON storage.objects;
CREATE POLICY cr_center10_assets_read ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='cctv-request-assets' AND EXISTS (
  SELECT 1 FROM public.cctv_request_files f JOIN public.cctv_request_cases c ON c.id=f.case_id
  WHERE f.storage_bucket=objects.bucket_id AND f.storage_path=objects.name
    AND public.cr_center10_can_read(c.center_id)
));

-- Additional read-only defense for direct table access (SECURITY DEFINER RPCs
-- continue using their original write checks). Existing field users are unchanged.
DO $guard$
DECLARE t text; pol text; predicate text := 'NOT public.cr_center10_can_read(1)';
BEGIN
  FOREACH t IN ARRAY ARRAY['cctv_request_cases','cctv_request_officers','cctv_request_case_officers','cctv_request_files','cctv_request_lpa_ai_details'] LOOP
    FOREACH pol IN ARRAY ARRAY['insert','update','delete'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I','cr_center10_no_'||pol,t);
      IF pol='insert' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)','cr_center10_no_'||pol,t,predicate);
      ELSIF pol='update' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)','cr_center10_no_'||pol,t,predicate,predicate);
      ELSE
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s)','cr_center10_no_'||pol,t,predicate);
      END IF;
    END LOOP;
  END LOOP;
END $guard$;
DROP POLICY IF EXISTS cr_center10_no_assets_insert ON storage.objects;
CREATE POLICY cr_center10_no_assets_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (bucket_id IS DISTINCT FROM 'cctv-request-assets' OR NOT public.cr_center10_can_read(1));
DROP POLICY IF EXISTS cr_center10_no_assets_update ON storage.objects;
CREATE POLICY cr_center10_no_assets_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
USING (bucket_id IS DISTINCT FROM 'cctv-request-assets' OR NOT public.cr_center10_can_read(1))
WITH CHECK (bucket_id IS DISTINCT FROM 'cctv-request-assets' OR NOT public.cr_center10_can_read(1));
DROP POLICY IF EXISTS cr_center10_no_assets_delete ON storage.objects;
CREATE POLICY cr_center10_no_assets_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING (bucket_id IS DISTINCT FROM 'cctv-request-assets' OR NOT public.cr_center10_can_read(1));

-- Extend ONLY the read-only LPR history RPC. Guard the known definition anchor.
DO $patch$
DECLARE d text; old text := 'NOT public.cctv_request_allow_center(v_center)';
  new text := 'NOT (public.cctv_request_allow_center(v_center) OR public.cr_center10_can_read(v_center))';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p
    WHERE p.oid=to_regprocedure('public.cctv_request_lpr_monthly(uuid)') AND p.provolatile='s';
  IF d IS NULL THEN RAISE EXCEPTION 'Missing STABLE LPR read RPC'; END IF;
  IF strpos(d,new)>0 THEN RETURN; END IF;
  IF (length(d)-length(replace(d,old,'')))<>length(old) THEN
    RAISE EXCEPTION 'Unexpected LPR read RPC definition; no changes committed';
  END IF;
  EXECUTE replace(d,old,new);
END $patch$;

-- Confirm the shared write helper still denies access for a real active center-10 user.
-- Also check table SELECT visibility against owner counts, without reading evidence bytes.
DO $verify$
DECLARE uid uuid; cid bigint; t text; expected bigint; actual bigint;
BEGIN
  SELECT id INTO uid FROM public.profiles WHERE active IS TRUE AND role::text='center' AND center_id=10 LIMIT 1;
  IF uid IS NULL THEN RAISE EXCEPTION 'No active center-10 profile to verify'; END IF;
  PERFORM set_config('request.jwt.claim.sub',uid::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
  FOREACH cid IN ARRAY ARRAY[1,2,4,7,8,9]::bigint[] LOOP
    IF NOT public.cr_center10_can_read(cid) OR public.cctv_request_allow_center(cid) IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Central read/write permission separation failed for center %',cid;
    END IF;
  END LOOP;
  -- A permissive SELECT policy cannot override an existing restrictive policy.
  SELECT count(*) INTO expected FROM public.cctv_request_cases WHERE center_id=ANY(ARRAY[1,2,4,7,8,9]);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO actual FROM public.cctv_request_cases WHERE center_id=ANY(ARRAY[1,2,4,7,8,9]);
  EXECUTE 'RESET ROLE';
  IF actual<>expected THEN RAISE EXCEPTION 'Center10 case visibility mismatch: % vs %',actual,expected; END IF;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
