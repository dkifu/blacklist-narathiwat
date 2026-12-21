-- VSS Repair Photos V1 (apply in Supabase SQL editor BEFORE deploying frontend).
-- Run once, in transaction. No existing repair RPC/table definition is replaced.
BEGIN;
SET LOCAL lock_timeout = '8s';
DO $$
BEGIN
  IF to_regclass('public.cctv_repair_orders') IS NULL OR
     to_regclass('public.cctv_repair_order_units') IS NULL OR
     to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION 'Missing existing repair/profile table';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.profiles'::regclass AND attname='repair_team_code' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Missing profiles.repair_team_code: inspect production schema';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.cctv_repair_orders'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'Repair order RLS must be enabled';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id='cctv-repair-photos') THEN
    RAISE EXCEPTION 'Bucket cctv-repair-photos already exists; inspect before applying';
  END IF;
END $$;

CREATE TABLE public.cctv_repair_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id bigint NOT NULL REFERENCES public.cctv_repair_orders(id) ON DELETE CASCADE,
  unit_id bigint,
  unit_label text,
  phase text NOT NULL CHECK (phase IN ('before','after')),
  source text NOT NULL CHECK (source IN ('camera','upload')),
  captured_at timestamptz,
  capture_time_label text CHECK (length(capture_time_label)<=120),
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m double precision CHECK (accuracy_m>=0 AND accuracy_m<10000000),
  location_name text CHECK (length(location_name)<=300),
  location_source text NOT NULL CHECK (location_source IN ('reverse','manual','unavailable')),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 4096),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 5242880),
  storage_path text NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','ready','removed')),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  removed_at timestamptz,
  removed_by uuid,
  CONSTRAINT vss_repair_photo_coords_pair CHECK ((latitude IS NULL)=(longitude IS NULL)),
  CONSTRAINT vss_repair_photo_location CHECK (
    (location_source='unavailable' AND location_name IS NULL)
    OR (location_source IN ('reverse','manual') AND location_name IS NOT NULL)
  ),
  CONSTRAINT vss_repair_photo_object_path CHECK (storage_path=order_id::text || '/' || id::text || '.jpg')
);
CREATE INDEX vss_repair_photos_order_idx ON public.cctv_repair_photos(order_id,phase,created_at);

CREATE TABLE public.cctv_repair_photo_reports (
  order_id bigint PRIMARY KEY REFERENCES public.cctv_repair_orders(id) ON DELETE CASCADE,
  before_ids uuid[] NOT NULL,
  after_ids uuid[] NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vss_repair_photo_pair_count CHECK (cardinality(before_ids) IN (1,2) AND cardinality(before_ids)=cardinality(after_ids))
);

ALTER TABLE public.cctv_repair_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cctv_repair_photo_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cctv_repair_photos,public.cctv_repair_photo_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cctv_repair_photos,public.cctv_repair_photo_reports TO authenticated;

-- Active profile check; no arbitrary user selector.
CREATE FUNCTION public.vss_repair_photo_active() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE) $$;
-- Invoker SELECT below respects the existing order RLS; do not invent broader read scopes.
CREATE FUNCTION public.vss_repair_photo_can_read(p_order_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT public.vss_repair_photo_active() AND EXISTS (SELECT 1 FROM public.cctv_repair_orders o WHERE o.id=p_order_id AND o.status<>'draft') $$;
-- Same write scope as TechnicianRepair.canManage + order status, rechecked in database.
CREATE FUNCTION public.vss_repair_photo_can_write(p_order_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS (
   SELECT 1 FROM public.cctv_repair_orders o JOIN public.profiles p ON p.id=auth.uid()
   WHERE o.id=p_order_id AND p.active IS TRUE
     AND o.status IN ('submitted','accepted','in_progress','completed','closed')
     AND (
       lower(btrim(p.role::text))='admin'
       OR (lower(btrim(p.role::text))='technician'
         AND lower(btrim(p.repair_team_code::text))=lower(btrim(o.team_code::text))
         AND ((lower(btrim(o.team_code::text))='takbai' AND o.center_id IN (1,7,8))
           OR (lower(btrim(o.team_code::text))='pattani' AND o.center_id IN (2,4,9))))
     )
 )
$$;
CREATE POLICY vss_repair_photo_read ON public.cctv_repair_photos FOR SELECT TO authenticated
 USING (public.vss_repair_photo_can_read(order_id) AND (state='ready' OR public.vss_repair_photo_can_write(order_id)));
CREATE POLICY vss_repair_photo_report_read ON public.cctv_repair_photo_reports FOR SELECT TO authenticated
 USING (public.vss_repair_photo_can_read(order_id));

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES ('cctv-repair-photos','cctv-repair-photos',false,5242880,ARRAY['image/jpeg']);
-- Restrictive policies also prevent pre-existing permissive wildcard Storage policies
-- from widening access to this new bucket. Other buckets are not changed.
CREATE POLICY vss_repair_photo_storage_select_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id<>'cctv-repair-photos' OR (
   auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.cctv_repair_photos p
   WHERE p.storage_path=storage.objects.name AND public.vss_repair_photo_can_read(p.order_id)
     AND (p.state='ready' OR (p.state IN ('pending','removed') AND public.vss_repair_photo_can_write(p.order_id))))));
CREATE POLICY vss_repair_photo_storage_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id<>'cctv-repair-photos' OR (
   auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.cctv_repair_photos p
     WHERE p.storage_path=storage.objects.name AND p.state='pending' AND p.created_by=auth.uid()
       AND public.vss_repair_photo_can_read(p.order_id) AND public.vss_repair_photo_can_write(p.order_id))));
CREATE POLICY vss_repair_photo_storage_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (bucket_id<>'cctv-repair-photos') WITH CHECK (bucket_id<>'cctv-repair-photos');
CREATE POLICY vss_repair_photo_storage_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING (bucket_id<>'cctv-repair-photos' OR (
   auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.cctv_repair_photos p
   WHERE p.storage_path=storage.objects.name AND p.state='removed' AND public.vss_repair_photo_can_write(p.order_id))));
CREATE POLICY vss_repair_photo_storage_anon_gate ON storage.objects AS RESTRICTIVE FOR ALL TO anon
 USING (bucket_id<>'cctv-repair-photos') WITH CHECK (bucket_id<>'cctv-repair-photos');
CREATE POLICY vss_repair_photo_storage_select ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id='cctv-repair-photos');
CREATE POLICY vss_repair_photo_storage_insert ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id='cctv-repair-photos');
CREATE POLICY vss_repair_photo_storage_delete ON storage.objects FOR DELETE TO authenticated
 USING (bucket_id='cctv-repair-photos');

-- Reserve immutable metadata and upload path; serialized per order.
CREATE FUNCTION public.vss_repair_photo_begin(p_order_id bigint,p_id uuid,p_phase text,p_source text,
 p_unit_id bigint,p_captured_at timestamptz,p_capture_time_label text,p_latitude double precision,
 p_longitude double precision,p_accuracy_m double precision,p_location_name text,p_location_source text,
 p_width integer,p_height integer,p_file_size_bytes integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_label text; v_path text;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  IF p_unit_id IS NOT NULL THEN
    SELECT unit_label INTO v_label FROM public.cctv_repair_order_units WHERE id=p_unit_id AND order_id=p_order_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unit does not belong to order'; END IF;
  END IF;
  v_path:=p_order_id::text || '/' || p_id::text || '.jpg';
  -- Retry the same client UUID safely after a lost network response.
  IF EXISTS (SELECT 1 FROM public.cctv_repair_photos WHERE id=p_id) THEN
    IF EXISTS (SELECT 1 FROM public.cctv_repair_photos p WHERE p.id=p_id AND p.order_id=p_order_id
       AND p.created_by=auth.uid() AND p.state IN ('pending','ready')
       AND ROW(p.phase,p.source,p.unit_id,p.captured_at,p.capture_time_label,p.latitude,p.longitude,p.accuracy_m,
         p.location_name,p.location_source,p.width,p.height,p.file_size_bytes) IS NOT DISTINCT FROM
       ROW(p_phase,p_source,p_unit_id,p_captured_at,p_capture_time_label,p_latitude,p_longitude,p_accuracy_m,
         p_location_name,p_location_source,p_width,p_height,p_file_size_bytes)) THEN RETURN v_path; END IF;
    RAISE EXCEPTION 'Upload metadata conflict; use a new upload';
  END IF;
  INSERT INTO public.cctv_repair_photos(id,order_id,unit_id,unit_label,phase,source,captured_at,capture_time_label,
    latitude,longitude,accuracy_m,location_name,location_source,width,height,file_size_bytes,storage_path)
  VALUES (p_id,p_order_id,p_unit_id,v_label,p_phase,p_source,p_captured_at,p_capture_time_label,
    p_latitude,p_longitude,p_accuracy_m,p_location_name,p_location_source,p_width,p_height,p_file_size_bytes,v_path);
  RETURN v_path;
END $$;
CREATE FUNCTION public.vss_repair_photo_finish(p_order_id bigint,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_photo public.cctv_repair_photos%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_photo FROM public.cctv_repair_photos WHERE id=p_id AND order_id=p_order_id FOR UPDATE;
  IF NOT FOUND OR v_photo.created_by<>auth.uid() OR v_photo.state NOT IN ('pending','ready') THEN RAISE EXCEPTION 'Invalid upload'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=v_photo.storage_path) THEN
    RAISE EXCEPTION 'Uploaded object not found';
  END IF;
  UPDATE public.cctv_repair_photos SET state='ready',ready_at=coalesce(ready_at,now()) WHERE id=p_id;
  RETURN true;
END $$;
-- Mark unselected picture removed (audit metadata stays); Storage API can remove bytes afterwards.
CREATE FUNCTION public.vss_repair_photo_remove(p_order_id bigint,p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_path text;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.cctv_repair_photo_reports WHERE order_id=p_order_id AND
      (p_id=ANY(before_ids) OR p_id=ANY(after_ids))) THEN
    RAISE EXCEPTION 'Remove this picture from the report selection first';
  END IF;
  UPDATE public.cctv_repair_photos SET state='removed', removed_at=coalesce(removed_at,now()), removed_by=coalesce(removed_by,auth.uid())
    WHERE id=p_id AND order_id=p_order_id RETURNING storage_path INTO v_path;
  IF NOT FOUND THEN RAISE EXCEPTION 'Photo not found'; END IF;
  RETURN v_path;
END $$;
CREATE FUNCTION public.vss_repair_photo_select(p_order_id bigint,p_before uuid[],p_after uuid[],p_expected_revision integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_rev integer; v_count integer;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  IF p_before IS NULL OR p_after IS NULL OR cardinality(p_before) NOT IN (1,2) OR cardinality(p_before)<>cardinality(p_after) THEN
    RAISE EXCEPTION 'Select 1+1 or 2+2 pictures';
  END IF;
  SELECT count(*) INTO v_count FROM public.cctv_repair_photos p
    WHERE p.order_id=p_order_id AND p.phase='before' AND p.state='ready' AND p.id=ANY(p_before)
      AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=p.storage_path);
  IF v_count<>cardinality(p_before) THEN RAISE EXCEPTION 'Invalid before pictures'; END IF;
  SELECT count(*) INTO v_count FROM public.cctv_repair_photos p
    WHERE p.order_id=p_order_id AND p.phase='after' AND p.state='ready' AND p.id=ANY(p_after)
      AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=p.storage_path);
  IF v_count<>cardinality(p_after) THEN RAISE EXCEPTION 'Invalid after pictures'; END IF;
  SELECT revision INTO v_rev FROM public.cctv_repair_photo_reports WHERE order_id=p_order_id;
  IF coalesce(v_rev,0) IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Report changed; reload and try again'; END IF;
  INSERT INTO public.cctv_repair_photo_reports(order_id,before_ids,after_ids,revision,updated_by)
    VALUES (p_order_id,p_before,p_after,coalesce(v_rev,0)+1,auth.uid())
    ON CONFLICT(order_id) DO UPDATE SET before_ids=excluded.before_ids,after_ids=excluded.after_ids,
      revision=excluded.revision,updated_at=now(),updated_by=auth.uid();
  RETURN coalesce(v_rev,0)+1;
END $$;

REVOKE ALL ON FUNCTION public.vss_repair_photo_active(),public.vss_repair_photo_can_read(bigint),public.vss_repair_photo_can_write(bigint),
 public.vss_repair_photo_begin(bigint,uuid,text,text,bigint,timestamptz,text,double precision,double precision,double precision,text,text,integer,integer,integer),
 public.vss_repair_photo_finish(bigint,uuid),public.vss_repair_photo_remove(bigint,uuid),public.vss_repair_photo_select(bigint,uuid[],uuid[],integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_repair_photo_active(),public.vss_repair_photo_can_read(bigint),public.vss_repair_photo_can_write(bigint),
 public.vss_repair_photo_begin(bigint,uuid,text,text,bigint,timestamptz,text,double precision,double precision,double precision,text,text,integer,integer,integer),
 public.vss_repair_photo_finish(bigint,uuid),public.vss_repair_photo_remove(bigint,uuid),public.vss_repair_photo_select(bigint,uuid[],uuid[],integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
-- Storage objects are intentionally NOT removed with SQL. When an existing hard-delete
-- RPC deletes a repair order, metadata cascades but object bytes require admin Storage API cleanup.
-- Read-only orphan audit (run as admin; not a deletion command):
-- SELECT o.name FROM storage.objects o LEFT JOIN public.cctv_repair_photos p ON p.storage_path=o.name
-- WHERE o.bucket_id='cctv-repair-photos' AND (p.id IS NULL OR p.state='removed');
