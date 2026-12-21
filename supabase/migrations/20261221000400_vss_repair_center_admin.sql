-- VSS_REPAIR_PHOTOS_V6: active Admin can manage center evidence across centers.
BEGIN;
SET LOCAL lock_timeout='8s';
DO $$
BEGIN
  IF to_regclass('public.cctv_repair_center_evidence') IS NULL
     OR to_regprocedure('public.vss_center_evidence_can_write(bigint)') IS NULL
     OR to_regprocedure('public.vss_center_evidence_can_remove(bigint)') IS NULL
     OR to_regprocedure('public.vss_center_evidence_finish(bigint,uuid)') IS NULL
  THEN RAISE EXCEPTION 'Install repair center evidence V5 first'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.vss_center_evidence_can_write(p_order_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
SELECT EXISTS (
 SELECT 1 FROM public.cctv_repair_orders o JOIN public.profiles p ON p.id=auth.uid()
 WHERE o.id=p_order_id AND p.active IS TRUE
 AND (
   lower(btrim(p.role::text))='admin'
   OR (lower(btrim(p.role::text))='center'
       AND p.center_id=o.center_id AND p.center_id IN (1,2,4,7,8,9))
 )
 AND o.status IN ('submitted','accepted','in_progress','completed','closed')
)
$$;

CREATE OR REPLACE FUNCTION public.vss_center_evidence_can_remove(p_order_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
SELECT EXISTS (
 SELECT 1 FROM public.cctv_repair_orders o JOIN public.profiles p ON p.id=auth.uid()
 WHERE o.id=p_order_id AND p.active IS TRUE
 AND (
   lower(btrim(p.role::text))='admin'
   OR (lower(btrim(p.role::text))='center'
       AND p.center_id=o.center_id AND p.center_id IN (1,2,4,7,8,9))
 )
 AND o.status IN ('submitted','accepted','in_progress','completed','closed','cancelled')
)
$$;

-- Admin can complete an upload left pending by the center only when its actual
-- Storage object exists. Normal center accounts must remain the upload owner.
CREATE OR REPLACE FUNCTION public.vss_center_evidence_finish(p_order_id bigint,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.cctv_repair_center_evidence%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT public.vss_center_evidence_can_write(p_order_id)
  THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.cctv_repair_center_evidence WHERE id=p_id AND order_id=p_order_id FOR UPDATE;
  IF NOT FOUND OR r.state NOT IN ('pending','ready') OR (
    r.created_by<>auth.uid() AND NOT EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE
      AND lower(btrim(p.role::text))='admin'
    )
  ) THEN RAISE EXCEPTION 'Invalid upload'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='cctv-repair-center-evidence' AND name=r.storage_path)
  THEN RAISE EXCEPTION 'Storage object not found'; END IF;
  UPDATE public.cctv_repair_center_evidence SET state='ready',ready_at=coalesce(ready_at,now()) WHERE id=p_id;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.vss_center_evidence_can_write(bigint),
 public.vss_center_evidence_can_remove(bigint),public.vss_center_evidence_finish(bigint,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_center_evidence_can_write(bigint),
 public.vss_center_evidence_can_remove(bigint),public.vss_center_evidence_finish(bigint,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
