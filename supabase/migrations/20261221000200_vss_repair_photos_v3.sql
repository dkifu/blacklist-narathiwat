-- VSS_REPAIR_PHOTOS_V3 — independent selection counts, automatic choices, hard-delete metadata.
-- Apply before V3 frontend deployment. No change to existing order tables or other buckets.
BEGIN;
SET LOCAL lock_timeout='8s';

DO $$
BEGIN
  IF to_regclass('public.cctv_repair_photos') IS NULL
    OR to_regclass('public.cctv_repair_photo_reports') IS NULL
    OR to_regprocedure('public.vss_repair_photo_finish(bigint,uuid)') IS NULL
    OR to_regprocedure('public.vss_repair_photo_remove(bigint,uuid)') IS NULL
    OR to_regprocedure('public.vss_repair_photo_select(bigint,uuid[],uuid[],integer)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='cctv-repair-photos' AND public=false) THEN
    RAISE EXCEPTION 'V1 private repair photo schema not installed';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.cctv_repair_photo_reports'::regclass
      AND attname='waiting_for_new_photo' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'V3 already installed';
  END IF;
END $$;

ALTER TABLE public.cctv_repair_photo_reports
  DROP CONSTRAINT vss_repair_photo_pair_count,
  ADD COLUMN waiting_for_new_photo boolean NOT NULL DEFAULT false,
  ADD COLUMN before_manual boolean NOT NULL DEFAULT false,
  ADD COLUMN after_manual boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT vss_repair_photo_independent_counts CHECK (
    cardinality(before_ids) BETWEEN 0 AND 2 AND cardinality(after_ids) BETWEEN 0 AND 2
    AND (NOT waiting_for_new_photo OR (cardinality(before_ids)=0 AND cardinality(after_ids)=0))
  );

-- Internal helper; only callable by the owner/authorized SECURITY DEFINER RPCs.
-- Caller holds the order lock. A new ready image is the only way to clear the delete hold.
CREATE FUNCTION public.vss_repair_photo_sync_v3(p_order_id bigint,p_new_photo boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  r public.cctv_repair_photo_reports%ROWTYPE;
  v_before uuid[]; v_after uuid[];
  b uuid[]; a uuid[];
  bm boolean:=false; am boolean:=false;
  actor uuid;
BEGIN
  SELECT * INTO r FROM public.cctv_repair_photo_reports WHERE order_id=p_order_id;
  IF coalesce(r.waiting_for_new_photo,false) AND NOT p_new_photo THEN RETURN; END IF;

  SELECT coalesce(array_agg(p.id ORDER BY p.created_at,p.id),ARRAY[]::uuid[]) INTO v_before
  FROM public.cctv_repair_photos p
  WHERE p.order_id=p_order_id AND p.phase='before' AND p.state='ready'
    AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=p.storage_path);
  SELECT coalesce(array_agg(p.id ORDER BY p.created_at,p.id),ARRAY[]::uuid[]) INTO v_after
  FROM public.cctv_repair_photos p
  WHERE p.order_id=p_order_id AND p.phase='after' AND p.state='ready'
    AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=p.storage_path);

  IF cardinality(v_before)<=2 THEN b:=v_before;
  ELSIF coalesce(r.before_manual,false) AND cardinality(r.before_ids) BETWEEN 1 AND 2
    AND r.before_ids <@ v_before THEN b:=r.before_ids; bm:=true;
  ELSE b:=ARRAY[]::uuid[]; END IF;
  IF cardinality(v_after)<=2 THEN a:=v_after;
  ELSIF coalesce(r.after_manual,false) AND cardinality(r.after_ids) BETWEEN 1 AND 2
    AND r.after_ids <@ v_after THEN a:=r.after_ids; am:=true;
  ELSE a:=ARRAY[]::uuid[]; END IF;

  IF r.order_id IS NOT NULL AND NOT r.waiting_for_new_photo AND
    ROW(r.before_ids,r.after_ids,r.before_manual,r.after_manual) IS NOT DISTINCT FROM ROW(b,a,bm,am)
  THEN RETURN; END IF;

  actor:=coalesce(auth.uid(),r.updated_by);
  IF actor IS NULL THEN
    SELECT created_by INTO actor FROM public.cctv_repair_photos WHERE order_id=p_order_id AND state='ready'
      ORDER BY created_at DESC,id DESC LIMIT 1;
  END IF;
  IF actor IS NULL THEN RETURN; END IF;

  INSERT INTO public.cctv_repair_photo_reports(order_id,before_ids,after_ids,revision,updated_by,
    waiting_for_new_photo,before_manual,after_manual)
  VALUES(p_order_id,b,a,coalesce(r.revision,0)+1,actor,false,bm,am)
  ON CONFLICT(order_id) DO UPDATE SET before_ids=excluded.before_ids,after_ids=excluded.after_ids,
    revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now(),
    waiting_for_new_photo=false,before_manual=excluded.before_manual,after_manual=excluded.after_manual;
END $$;
REVOKE ALL ON FUNCTION public.vss_repair_photo_sync_v3(bigint,boolean) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.vss_repair_photo_finish(p_order_id bigint,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_photo public.cctv_repair_photos%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_photo FROM public.cctv_repair_photos WHERE id=p_id AND order_id=p_order_id FOR UPDATE;
  IF NOT FOUND OR v_photo.created_by<>auth.uid() OR v_photo.state NOT IN ('pending','ready') THEN
    RAISE EXCEPTION 'Invalid upload';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=v_photo.storage_path) THEN
    RAISE EXCEPTION 'Uploaded object not found';
  END IF;
  -- A retry of an already-ready photo must not clear the delete hold.
  IF v_photo.state='pending' THEN
    UPDATE public.cctv_repair_photos SET state='ready',ready_at=coalesce(ready_at,now()) WHERE id=p_id;
    PERFORM public.vss_repair_photo_sync_v3(p_order_id,true);
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.vss_repair_photo_remove(p_order_id bigint,p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.cctv_repair_photos%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO p FROM public.cctv_repair_photos WHERE id=p_id AND order_id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Photo not found'; END IF;
  IF p.state='ready' THEN
    -- Invalidate page 2 atomically, even if the photo was not selected.
    INSERT INTO public.cctv_repair_photo_reports(order_id,before_ids,after_ids,revision,updated_by,waiting_for_new_photo)
    VALUES(p_order_id,ARRAY[]::uuid[],ARRAY[]::uuid[],1,auth.uid(),true)
    ON CONFLICT(order_id) DO UPDATE SET before_ids=ARRAY[]::uuid[],after_ids=ARRAY[]::uuid[],
      revision=cctv_repair_photo_reports.revision+1,updated_by=auth.uid(),updated_at=now(),
      waiting_for_new_photo=true,before_manual=false,after_manual=false;
  END IF;
  UPDATE public.cctv_repair_photos SET state='removed',removed_at=coalesce(removed_at,now()),
    removed_by=coalesce(removed_by,auth.uid()) WHERE id=p_id;
  RETURN p.storage_path;
END $$;

-- Remove bytes via Storage API first. This RPC removes the metadata only if no object remains.
-- Retry state remains visible to authorized technicians if Storage removal fails.
CREATE FUNCTION public.vss_repair_photo_purge(p_order_id bigint,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.cctv_repair_photos%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO p FROM public.cctv_repair_photos WHERE id=p_id AND order_id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN true; END IF;
  IF p.state<>'removed' THEN RAISE EXCEPTION 'Photo is not marked for deletion'; END IF;
  IF EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=p.storage_path) THEN
    RAISE EXCEPTION 'Storage object still exists; retry deletion';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cctv_repair_photo_reports WHERE order_id=p_order_id
       AND (p_id=ANY(before_ids) OR p_id=ANY(after_ids))) THEN
    RAISE EXCEPTION 'Photo still used in report';
  END IF;
  DELETE FROM public.cctv_repair_photos WHERE id=p_id AND order_id=p_order_id;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.vss_repair_photo_select(p_order_id bigint,p_before uuid[],p_after uuid[],p_expected_revision integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.cctv_repair_photo_reports%ROWTYPE; v_before uuid[]; v_after uuid[];
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_repair_photo_can_write(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.cctv_repair_photo_reports WHERE order_id=p_order_id;
  IF coalesce(r.waiting_for_new_photo,false) THEN RAISE EXCEPTION 'Add a new photo before generating page 2'; END IF;
  IF coalesce(r.revision,0) IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Report changed; reload and try again'; END IF;
  IF p_before IS NULL OR p_after IS NULL OR cardinality(p_before) NOT BETWEEN 1 AND 2 OR cardinality(p_after) NOT BETWEEN 1 AND 2
    OR array_position(p_before,NULL) IS NOT NULL OR array_position(p_after,NULL) IS NOT NULL
    OR (SELECT count(DISTINCT x) FROM unnest(p_before) x)<>cardinality(p_before)
    OR (SELECT count(DISTINCT x) FROM unnest(p_after) x)<>cardinality(p_after) THEN
    RAISE EXCEPTION 'Select 1 or 2 distinct pictures per phase';
  END IF;
  SELECT coalesce(array_agg(p.id ORDER BY p.created_at,p.id),ARRAY[]::uuid[]) INTO v_before
  FROM public.cctv_repair_photos p WHERE p.order_id=p_order_id AND p.phase='before' AND p.state='ready'
    AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=p.storage_path);
  SELECT coalesce(array_agg(p.id ORDER BY p.created_at,p.id),ARRAY[]::uuid[]) INTO v_after
  FROM public.cctv_repair_photos p WHERE p.order_id=p_order_id AND p.phase='after' AND p.state='ready'
    AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='cctv-repair-photos' AND o.name=p.storage_path);
  IF NOT (p_before <@ v_before) OR (cardinality(v_before)<=2 AND cardinality(p_before)<>cardinality(v_before))
    OR NOT (p_after <@ v_after) OR (cardinality(v_after)<=2 AND cardinality(p_after)<>cardinality(v_after)) THEN
    RAISE EXCEPTION 'Invalid pictures or missing automatically selected photos';
  END IF;
  IF cardinality(v_before)<=2 THEN p_before:=v_before; END IF;
  IF cardinality(v_after)<=2 THEN p_after:=v_after; END IF;
  INSERT INTO public.cctv_repair_photo_reports(order_id,before_ids,after_ids,revision,updated_by,
    waiting_for_new_photo,before_manual,after_manual)
  VALUES(p_order_id,p_before,p_after,coalesce(r.revision,0)+1,auth.uid(),false,cardinality(v_before)>2,cardinality(v_after)>2)
  ON CONFLICT(order_id) DO UPDATE SET before_ids=excluded.before_ids,after_ids=excluded.after_ids,
    revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now(),waiting_for_new_photo=false,
    before_manual=excluded.before_manual,after_manual=excluded.after_manual;
  RETURN coalesce(r.revision,0)+1;
END $$;

REVOKE ALL ON FUNCTION public.vss_repair_photo_finish(bigint,uuid),public.vss_repair_photo_remove(bigint,uuid),
 public.vss_repair_photo_select(bigint,uuid[],uuid[],integer),public.vss_repair_photo_purge(bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_repair_photo_finish(bigint,uuid),public.vss_repair_photo_remove(bigint,uuid),
 public.vss_repair_photo_select(bigint,uuid[],uuid[],integer),public.vss_repair_photo_purge(bigint,uuid) TO authenticated;

-- Preserve valid prior manual choices for >2 photos; auto-select <=2 per phase.
UPDATE public.cctv_repair_photo_reports SET before_manual=cardinality(before_ids)>0,after_manual=cardinality(after_ids)>0;
DO $$
DECLARE v_id bigint;
BEGIN
  FOR v_id IN SELECT order_id FROM public.cctv_repair_photos WHERE state='ready'
    UNION SELECT order_id FROM public.cctv_repair_photo_reports ORDER BY order_id LOOP
    PERFORM 1 FROM public.cctv_repair_orders WHERE id=v_id FOR UPDATE;
    PERFORM public.vss_repair_photo_sync_v3(v_id,false);
  END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
