BEGIN;
SET LOCAL lock_timeout = '8s';
-- VSS_REPAIR_MOVE_FIRST_V1
-- NULL sorts after prioritized units. Old rows and new inserts remain in ID order.
ALTER TABLE public.cctv_repair_order_units ADD COLUMN sort_order bigint;

CREATE FUNCTION public.cctv_repair_move_unit_first(p_order_id bigint, p_unit_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_order public.cctv_repair_orders%ROWTYPE;
  v_first bigint;
  v_rank bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_order FROM public.cctv_repair_orders
    WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Repair order not found'; END IF;
  IF v_order.center_id IS NULL OR v_order.center_id=10 OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id=auth.uid() AND p.active IS TRUE AND (
      lower(btrim(p.role::text)) IN ('admin','supervisor') OR
      (lower(btrim(p.role::text)) IN ('center','operator') AND p.center_id=v_order.center_id)
    )
  ) THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
  IF v_order.status IS NULL OR v_order.status NOT IN ('draft','submitted','accepted','in_progress')
     OR (v_order.status <> 'draft' AND v_order.repair_result_saved_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Repair order is locked' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cctv_repair_order_units u
      WHERE u.id=p_unit_id AND u.order_id=p_order_id) THEN
    RAISE EXCEPTION 'Unit not in this repair order';
  END IF;
  SELECT u.id INTO v_first FROM public.cctv_repair_order_units u
    WHERE u.order_id=p_order_id ORDER BY u.sort_order ASC NULLS LAST,u.id ASC LIMIT 1;
  IF v_first=p_unit_id THEN RETURN true; END IF;
  SELECT least(coalesce(min(u.sort_order),0),0)-1 INTO v_rank
    FROM public.cctv_repair_order_units u WHERE u.order_id=p_order_id;
  UPDATE public.cctv_repair_order_units SET sort_order=v_rank
    WHERE id=p_unit_id AND order_id=p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unit disappeared'; END IF;
  UPDATE public.cctv_repair_orders SET updated_at=now() WHERE id=p_order_id;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.cctv_repair_move_unit_first(bigint,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cctv_repair_move_unit_first(bigint,bigint) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
