-- VSS_REPAIR_CENTER_EVIDENCE_V5: separate, private CCTV confirmation photos.
BEGIN;
SET LOCAL lock_timeout='8s';
DO $$
BEGIN
  IF to_regprocedure('public.vss_repair_photo_can_read(bigint)') IS NULL
    OR to_regprocedure('public.vss_repair_photo_purge(bigint,uuid)') IS NULL
    OR to_regclass('public.cctv_repair_orders') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.cctv_repair_orders'::regclass AND relrowsecurity)
  THEN RAISE EXCEPTION 'Install repair photo V3 first'; END IF;
  IF to_regclass('public.cctv_repair_center_evidence') IS NOT NULL
    OR EXISTS (SELECT 1 FROM storage.buckets WHERE id='cctv-repair-center-evidence')
  THEN RAISE EXCEPTION 'Center evidence V5 already exists'; END IF;
END $$;

CREATE TABLE public.cctv_repair_center_evidence (
  id uuid PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES public.cctv_repair_orders(id) ON DELETE RESTRICT,
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 8),
  mime_type text NOT NULL CHECK (mime_type IN ('image/png','image/jpeg')),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 4096),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 10485760),
  storage_path text NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','ready','removed')),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  CONSTRAINT vss_center_evidence_slot UNIQUE(order_id,position) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT vss_center_evidence_path CHECK (storage_path=order_id::text||'/'||id::text||
    CASE mime_type WHEN 'image/png' THEN '.png' ELSE '.jpg' END)
);
ALTER TABLE public.cctv_repair_center_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cctv_repair_center_evidence FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.cctv_repair_center_evidence TO authenticated;

-- Only active station/center account belonging to the order, not technician, admin or central center 10.
CREATE FUNCTION public.vss_center_evidence_can_write(p_order_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
SELECT EXISTS (
 SELECT 1 FROM public.cctv_repair_orders o JOIN public.profiles p ON p.id=auth.uid()
 WHERE o.id=p_order_id AND p.active IS TRUE AND lower(btrim(p.role::text))='center'
 AND p.center_id=o.center_id AND p.center_id IN (1,2,4,7,8,9)
 AND o.status IN ('submitted','accepted','in_progress','completed','closed')
)
$$;
REVOKE ALL ON FUNCTION public.vss_center_evidence_can_write(bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_center_evidence_can_write(bigint) TO authenticated;

-- The owner may clean up evidence after cancellation so existing hard-delete workflow
-- can safely remove the order only after Storage files have been removed.
CREATE FUNCTION public.vss_center_evidence_can_remove(p_order_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
SELECT EXISTS (
 SELECT 1 FROM public.cctv_repair_orders o JOIN public.profiles p ON p.id=auth.uid()
 WHERE o.id=p_order_id AND p.active IS TRUE AND lower(btrim(p.role::text))='center'
 AND p.center_id=o.center_id AND p.center_id IN (1,2,4,7,8,9)
 AND o.status IN ('submitted','accepted','in_progress','completed','closed','cancelled')
)
$$;
REVOKE ALL ON FUNCTION public.vss_center_evidence_can_remove(bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_center_evidence_can_remove(bigint) TO authenticated;

CREATE POLICY vss_center_evidence_read ON public.cctv_repair_center_evidence FOR SELECT TO authenticated
 USING (public.vss_repair_photo_can_read(order_id) AND (state='ready' OR public.vss_center_evidence_can_remove(order_id)));

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES ('cctv-repair-center-evidence','cctv-repair-center-evidence',false,10485760,ARRAY['image/png','image/jpeg']);
CREATE POLICY vss_center_evidence_select_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id<>'cctv-repair-center-evidence' OR EXISTS (
 SELECT 1 FROM public.cctv_repair_center_evidence p WHERE p.storage_path=storage.objects.name
 AND public.vss_repair_photo_can_read(p.order_id)
 AND (p.state='ready' OR public.vss_center_evidence_can_remove(p.order_id))));
CREATE POLICY vss_center_evidence_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id<>'cctv-repair-center-evidence' OR EXISTS (
 SELECT 1 FROM public.cctv_repair_center_evidence p WHERE p.storage_path=storage.objects.name
 AND p.state='pending' AND p.created_by=auth.uid() AND public.vss_center_evidence_can_write(p.order_id)));
CREATE POLICY vss_center_evidence_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (bucket_id<>'cctv-repair-center-evidence') WITH CHECK (bucket_id<>'cctv-repair-center-evidence');
CREATE POLICY vss_center_evidence_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING (bucket_id<>'cctv-repair-center-evidence' OR EXISTS (
 SELECT 1 FROM public.cctv_repair_center_evidence p WHERE p.storage_path=storage.objects.name
 AND p.state='removed' AND public.vss_center_evidence_can_remove(p.order_id)));
CREATE POLICY vss_center_evidence_anon_gate ON storage.objects AS RESTRICTIVE FOR ALL TO anon
 USING (bucket_id<>'cctv-repair-center-evidence') WITH CHECK (bucket_id<>'cctv-repair-center-evidence');
CREATE POLICY vss_center_evidence_select ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id='cctv-repair-center-evidence');
CREATE POLICY vss_center_evidence_insert ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id='cctv-repair-center-evidence');
CREATE POLICY vss_center_evidence_delete ON storage.objects FOR DELETE TO authenticated
 USING (bucket_id='cctv-repair-center-evidence');

CREATE FUNCTION public.vss_center_evidence_begin(p_order_id bigint,p_id uuid,p_mime text,p_width int,p_height int,p_bytes int)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_slot smallint; v_path text; r public.cctv_repair_center_evidence%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_center_evidence_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  IF p_id IS NULL OR p_mime IS NULL OR p_mime NOT IN ('image/png','image/jpeg') THEN RAISE EXCEPTION 'Invalid image'; END IF;
  SELECT * INTO r FROM public.cctv_repair_center_evidence WHERE id=p_id;
  IF FOUND THEN
    IF r.order_id=p_order_id AND r.created_by=auth.uid() AND r.state IN ('pending','ready')
       AND ROW(r.mime_type,r.width,r.height,r.file_size_bytes) IS NOT DISTINCT FROM ROW(p_mime,p_width,p_height,p_bytes)
    THEN RETURN r.storage_path; END IF;
    RAISE EXCEPTION 'Upload conflict';
  END IF;
  SELECT n INTO v_slot FROM generate_series(1,8) n
  WHERE NOT EXISTS (SELECT 1 FROM public.cctv_repair_center_evidence p WHERE p.order_id=p_order_id AND p.position=n)
  ORDER BY n LIMIT 1;
  IF v_slot IS NULL THEN RAISE EXCEPTION 'Maximum 8 photos; finish or remove pending photos first'; END IF;
  v_path:=p_order_id::text||'/'||p_id::text||CASE p_mime WHEN 'image/png' THEN '.png' ELSE '.jpg' END;
  INSERT INTO public.cctv_repair_center_evidence(id,order_id,position,mime_type,width,height,file_size_bytes,storage_path)
  VALUES(p_id,p_order_id,v_slot,p_mime,p_width,p_height,p_bytes,v_path);
  RETURN v_path;
END $$;

CREATE FUNCTION public.vss_center_evidence_finish(p_order_id bigint,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.cctv_repair_center_evidence%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_center_evidence_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.cctv_repair_center_evidence WHERE id=p_id AND order_id=p_order_id FOR UPDATE;
  IF NOT FOUND OR r.state NOT IN ('pending','ready') OR r.created_by<>auth.uid() THEN RAISE EXCEPTION 'Invalid upload'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='cctv-repair-center-evidence' AND name=r.storage_path)
  THEN RAISE EXCEPTION 'Storage object not found'; END IF;
  UPDATE public.cctv_repair_center_evidence SET state='ready',ready_at=coalesce(ready_at,now()) WHERE id=p_id;
  RETURN true;
END $$;

CREATE FUNCTION public.vss_center_evidence_remove(p_order_id bigint,p_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_path text;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_center_evidence_can_remove(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  UPDATE public.cctv_repair_center_evidence SET state='removed' WHERE id=p_id AND order_id=p_order_id RETURNING storage_path INTO v_path;
  IF NOT FOUND THEN RAISE EXCEPTION 'Photo not found'; END IF;
  RETURN v_path;
END $$;

CREATE FUNCTION public.vss_center_evidence_purge(p_order_id bigint,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.cctv_repair_center_evidence%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_center_evidence_can_remove(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.cctv_repair_center_evidence WHERE id=p_id AND order_id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN true; END IF;
  IF r.state<>'removed' THEN RAISE EXCEPTION 'Photo not marked removed'; END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='cctv-repair-center-evidence' AND name=r.storage_path)
  THEN RAISE EXCEPTION 'Storage object still exists'; END IF;
  DELETE FROM public.cctv_repair_center_evidence WHERE id=p_id AND order_id=p_order_id;
  RETURN true;
END $$;

CREATE FUNCTION public.vss_center_evidence_reorder(p_order_id bigint,p_ids uuid[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_ids uuid[]; v_slots smallint[];
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_center_evidence_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT array_agg(id ORDER BY position),array_agg(position ORDER BY position) INTO v_ids,v_slots
  FROM public.cctv_repair_center_evidence WHERE order_id=p_order_id AND state='ready';
  IF p_ids IS NULL OR v_ids IS NULL OR cardinality(p_ids)<>cardinality(v_ids)
     OR NOT (p_ids @> v_ids AND p_ids <@ v_ids) OR array_position(p_ids,NULL) IS NOT NULL
  THEN RAISE EXCEPTION 'Photos changed; reload first'; END IF;
  UPDATE public.cctv_repair_center_evidence p SET position=v_slots[x.n::int]
  FROM unnest(p_ids) WITH ORDINALITY x(id,n)
  WHERE p.id=x.id AND p.order_id=p_order_id AND p.state='ready';
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.vss_center_evidence_begin(bigint,uuid,text,int,int,int),
 public.vss_center_evidence_finish(bigint,uuid),public.vss_center_evidence_remove(bigint,uuid),
 public.vss_center_evidence_purge(bigint,uuid),public.vss_center_evidence_reorder(bigint,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_center_evidence_begin(bigint,uuid,text,int,int,int),
 public.vss_center_evidence_finish(bigint,uuid),public.vss_center_evidence_remove(bigint,uuid),
 public.vss_center_evidence_purge(bigint,uuid),public.vss_center_evidence_reorder(bigint,uuid[]) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
