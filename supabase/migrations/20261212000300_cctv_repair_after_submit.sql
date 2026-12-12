BEGIN;

SET LOCAL lock_timeout='8s';

SET LOCAL standard_conforming_strings=on;

DO $preflight$
DECLARE n text;
BEGIN
  FOREACH n IN ARRAY ARRAY['order_id','order_unit_id','ping_source_date','ping_shift'] LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.cctv_repair_ping_consumptions'::regclass AND attname=n AND NOT attisdropped) THEN RAISE EXCEPTION 'Missing consumption column %',n; END IF;
  END LOOP;
  IF to_regprocedure('public.cctv_repair_available_units_for_order(bigint)') IS NOT NULL OR to_regprocedure('public.cctv_repair_center_cancel_order(bigint,text)') IS NOT NULL THEN RAISE EXCEPTION 'Patch already installed or conflicting function'; END IF;
END $preflight$;

DO $check$ BEGIN IF md5(regexp_replace(pg_get_functiondef(to_regprocedure('public.cctv_repair_add_unit(bigint,text,text)')), '[[:space:]]+', '', 'g')) IS DISTINCT FROM '7547bbe65123c9bc8734a52475bed467' THEN RAISE EXCEPTION 'Current function differs: cctv_repair_add_unit'; END IF; END $check$;

DO $check$ BEGIN IF md5(regexp_replace(pg_get_functiondef(to_regprocedure('public.cctv_repair_remove_unit(bigint,bigint)')), '[[:space:]]+', '', 'g')) IS DISTINCT FROM '97f3c391d28560c1e74ad27580d38f96' THEN RAISE EXCEPTION 'Current function differs: cctv_repair_remove_unit'; END IF; END $check$;

DO $check$ BEGIN IF md5(regexp_replace(pg_get_functiondef(to_regprocedure('public.cctv_repair_update_draft_info(bigint,text,date,time without time zone)')), '[[:space:]]+', '', 'g')) IS DISTINCT FROM '4bcb5f1c59c67b6482e7bcbe9ff61eca' THEN RAISE EXCEPTION 'Current function differs: cctv_repair_update_draft_info'; END IF; END $check$;

DO $check$ BEGIN IF md5(regexp_replace(pg_get_functiondef(to_regprocedure('public.cctv_repair_available_units_unconsumed(bigint,date,text)')), '[[:space:]]+', '', 'g')) IS DISTINCT FROM 'd0a0e07301bb1af7154a1251002845b8' THEN RAISE EXCEPTION 'Current function differs: cctv_repair_available_units_unconsumed'; END IF; END $check$;

DO $check$ BEGIN IF md5(regexp_replace(pg_get_functiondef(to_regprocedure('public.cctv_repair_cancel_submitted_order(bigint,text)')), '[[:space:]]+', '', 'g')) IS DISTINCT FROM '260e3651cbe7944511d4785d80f10517' THEN RAISE EXCEPTION 'Current function differs: cctv_repair_cancel_submitted_order'; END IF; END $check$;

CREATE OR REPLACE FUNCTION public.cctv_repair_available_units_for_order(p_order_id bigint)
 RETURNS TABLE(network_type text, unit_label text, total_camera_count integer, down_camera_count integer, full_outage boolean, first_camera_lat text, first_camera_long text, down_cameras jsonb, source_is_final boolean, source_updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  p_center_id bigint;
  p_report_date date;
  p_shift text;
BEGIN
  SELECT o.center_id,o.report_date,o.shift INTO p_center_id,p_report_date,p_shift
  FROM public.cctv_repair_orders o
  WHERE o.id=p_order_id AND o.center_id<>10
    AND o.status IN ('draft','submitted','accepted','in_progress')
    AND (o.status='draft' OR o.repair_result_saved_at IS NULL);
  IF NOT FOUND THEN RAISE EXCEPTION 'Order is not editable' USING ERRCODE='42501'; END IF;

  -- ตรวจสิทธิ์ก่อนอ่านข้อมูล
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.active IS TRUE
      AND (
        lower(btrim(p.role::text))
          IN ('admin','supervisor')

        OR (
          lower(btrim(p.role::text))
            IN ('center','operator')
          AND p.center_id = p_center_id
        )
      )
  ) THEN

    RAISE EXCEPTION
      'ไม่มีสิทธิ์ดูผล Ping ของศูนย์นี้'
      USING ERRCODE = '42501';

  END IF;

  RETURN QUERY

  SELECT a.*

  FROM public.cctv_repair_available_units(
    p_center_id,
    p_report_date,
    p_shift
  ) a

  CROSS JOIN LATERAL (
    SELECT
      public.cctv_repair_unit_last_ping_at(
        p_center_id,
        p_report_date,
        p_shift,
        a.network_type,
        a.unit_label
      ) AS ping_at
  ) source_run

  WHERE NOT EXISTS (
    SELECT 1
    FROM public.cctv_repair_ping_consumptions c

    WHERE c.center_id = p_center_id
      AND NOT (c.order_id IS NOT DISTINCT FROM p_order_id
        AND c.ping_source_date IS NOT DISTINCT FROM p_report_date
        AND c.ping_shift IS NOT DISTINCT FROM p_shift)
      AND c.network_type = a.network_type
      AND c.unit_label = a.unit_label

      AND (
        source_run.ping_at IS NULL
        OR c.consumed_at >= source_run.ping_at
      )
  )

  -- ห้ามเปิดซ้ำถ้ายังมีใบงานค้างอยู่
  AND NOT EXISTS (
    SELECT 1
    FROM public.cctv_repair_order_units u

    JOIN public.cctv_repair_orders o
      ON o.id = u.order_id

    WHERE o.center_id = p_center_id
      AND u.network_type = a.network_type
      AND u.unit_label = a.unit_label

      AND o.status IN (
        'draft',
        'submitted',
        'accepted',
        'in_progress',
        'completed'
      )
  );

END;
$function$;

DO $migration$
DECLARE d text; n integer; before_patch text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.cctv_repair_order_units'::regclass
    AND NOT t.tgisinternal AND t.tgfoid=to_regprocedure('public.cctv_repair_claim_ping_after_insert()')
    AND (t.tgtype & 4)=4 AND (t.tgtype & 2)=0 AND (t.tgtype & 1)=1 AND t.tgenabled IN ('O','A')) THEN
    RAISE EXCEPTION 'Expected active AFTER INSERT Ping claim trigger not found';
  END IF;
  SELECT pg_get_functiondef(to_regprocedure('public.cctv_repair_claim_ping_after_insert()')) INTO d;
  IF d IS NULL THEN RAISE EXCEPTION 'Missing Ping claim function'; END IF;
  -- Do not replace uninspected trigger code; edit only verified patterns, fail closed on drift.
  before_patch := d;
  SELECT count(*) INTO n FROM regexp_matches(d, 'v_order[.]status[[:space:]]*(<>|!=|IS[[:space:]]+DISTINCT[[:space:]]+FROM)[[:space:]]*''draft''', 'gi');
  IF n<>1 THEN RAISE EXCEPTION 'Ping claim trigger status anchor differs; inspect trigger definition'; END IF;
  d := regexp_replace(d, 'v_order[.]status[[:space:]]*(<>|!=|IS[[:space:]]+DISTINCT[[:space:]]+FROM)[[:space:]]*''draft''',
    '(v_order.status NOT IN (''draft'',''submitted'',''accepted'',''in_progress'') OR (v_order.status<>''draft'' AND v_order.repair_result_saved_at IS NOT NULL))', 'i');
  -- Only the claim's consumed-evidence predicate is changed. Existing lock and insert remain.
  SELECT count(*) INTO n FROM regexp_matches(d, 'FROM[[:space:]]+public[.]cctv_repair_ping_consumptions[[:space:]]+(AS[[:space:]]+)?c[[:space:]]+WHERE[[:space:]]+c[.]center_id[[:space:]]*=[[:space:]]*v_order[.]center_id', 'gi');
  IF n<>1 THEN RAISE EXCEPTION 'Ping claim trigger consumption anchor differs; inspect trigger definition'; END IF;
  d := regexp_replace(d, 'FROM[[:space:]]+public[.]cctv_repair_ping_consumptions[[:space:]]+(AS[[:space:]]+)?c[[:space:]]+WHERE[[:space:]]+c[.]center_id[[:space:]]*=[[:space:]]*v_order[.]center_id',
    'FROM public.cctv_repair_ping_consumptions c WHERE c.center_id=v_order.center_id AND NOT (c.order_id IS NOT DISTINCT FROM v_order.id AND c.ping_source_date IS NOT DISTINCT FROM v_order.report_date AND c.ping_shift IS NOT DISTINCT FROM v_order.shift)', 'i');
  IF d=before_patch THEN RAISE EXCEPTION 'No trigger change'; END IF;
  EXECUTE d;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.cctv_repair_add_unit(p_order_id bigint, p_network_type text, p_unit_label text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_center_id bigint;

  v_order public.cctv_repair_orders%ROWTYPE;
  v_source record;

  v_unit_id bigint;
  v_lat double precision;
  v_long double precision;
BEGIN

  -- 1. ตรวจการเข้าสู่ระบบ
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อน'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    lower(btrim(p.role)),
    p.center_id
  INTO
    v_role,
    v_center_id
  FROM public.profiles p
  WHERE p.id = v_user_id
    AND p.active IS TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่มีสิทธิ์ใช้งาน'
      USING ERRCODE = '42501';
  END IF;

  -- 2. ตรวจข้อมูลการ์ดที่เลือก
  IF p_order_id IS NULL
     OR p_network_type IS NULL
     OR p_network_type NOT IN ('general', 'checkpoint')
     OR p_unit_label IS NULL
     OR btrim(p_unit_label) = ''
  THEN
    RAISE EXCEPTION 'ข้อมูลตู้หรือด่านไม่ถูกต้อง';
  END IF;

  -- 3. ล็อกใบงานระหว่างเพิ่มรายการ
  SELECT *
  INTO v_order
  FROM public.cctv_repair_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบใบแจ้งซ่อม';
  END IF;

  -- 4. ตรวจสิทธิ์ศูนย์
  IF v_role IN ('admin', 'supervisor') THEN
    NULL;

  ELSIF v_role IN ('center', 'operator')
     AND v_center_id = v_order.center_id THEN
    NULL;

  ELSE
    RAISE EXCEPTION 'ไม่มีสิทธิ์แก้ไขใบแจ้งซ่อมนี้'
      USING ERRCODE = '42501';
  END IF;

  -- 5. แก้ไขรายการได้เฉพาะใบงาน Draft
  IF v_order.status NOT IN ('draft','submitted','accepted','in_progress')
     OR v_order.center_id = 10
     OR (v_order.status <> 'draft' AND v_order.repair_result_saved_at IS NOT NULL) THEN
    RAISE EXCEPTION
      'ใบงานนี้ส่งแล้ว ไม่สามารถเพิ่มรายการได้';
  END IF;

  -- Serialize competing claims from the same center.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cctv_repair_center_edit:' || v_order.center_id::text,0));
  -- 6. ตรวจข้อมูลจากรายงาน Ping จริง
  SELECT *
  INTO v_source
  FROM public.cctv_repair_available_units_for_order(v_order.id) AS u
  WHERE u.network_type = p_network_type
    AND u.unit_label = btrim(p_unit_label);

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'ไม่พบตู้หรือด่านที่มีกล้อง Offline ในรายงานที่เลือก';
  END IF;

  IF v_source.source_is_final IS NOT TRUE THEN
    RAISE EXCEPTION 'Ping report must be confirmed first';
  END IF;
  -- 7. ตรวจพิกัดก่อนแปลงเป็นตัวเลข
  v_lat := NULL;
  v_long := NULL;

  IF v_source.first_camera_lat
       ~ '^-?[0-9]+([.][0-9]+)?$'
  THEN
    v_lat :=
      v_source.first_camera_lat::double precision;
  END IF;

  IF v_source.first_camera_long
       ~ '^-?[0-9]+([.][0-9]+)?$'
  THEN
    v_long :=
      v_source.first_camera_long::double precision;
  END IF;

  -- ไม่เก็บพิกัดที่อยู่นอกช่วงภูมิศาสตร์
  IF v_lat IS NOT NULL
     AND (v_lat < -90 OR v_lat > 90)
  THEN
    v_lat := NULL;
  END IF;

  IF v_long IS NOT NULL
     AND (v_long < -180 OR v_long > 180)
  THEN
    v_long := NULL;
  END IF;

  -- 8. บันทึก Snapshot จากข้อมูลต้นทาง
  INSERT INTO public.cctv_repair_order_units (
    order_id,
    network_type,
    unit_label,
    source_report_date,
    source_shift,
    total_camera_count,
    down_camera_count,
    full_outage,
    latitude,
    longitude,
    camera_snapshot
  )
  VALUES (
    v_order.id,
    v_source.network_type,
    v_source.unit_label,
    v_order.report_date,
    v_order.shift,
    v_source.total_camera_count,
    v_source.down_camera_count,
    v_source.full_outage,
    v_lat,
    v_long,
    v_source.down_cameras
  )

  -- หากมีรายการนี้แล้ว ไม่เขียนทับ Snapshot เดิม
  ON CONFLICT (
    order_id,
    network_type,
    unit_label
  ) DO NOTHING

  RETURNING id INTO v_unit_id;

  -- 9. ถ้าเพิ่มรายการใหม่ บันทึกประวัติ
  IF v_unit_id IS NOT NULL THEN

    INSERT INTO public.cctv_repair_history (
      order_id,
      action,
      previous_status,
      new_status,
      actor_id,
      action_detail
    )
    VALUES (
      v_order.id,
      'unit_added',
      v_order.status,
    v_order.status,
      v_user_id,
      jsonb_build_object(
        'unit_id', v_unit_id,
        'network_type', v_source.network_type,
        'unit_label', v_source.unit_label,
        'total_camera_count',
          v_source.total_camera_count,
        'down_camera_count',
          v_source.down_camera_count,
        'source_is_final',
          v_source.source_is_final
      )
    );

  ELSE

    -- เพิ่มซ้ำ: คืน ID เดิม ไม่สร้างซ้ำ
    SELECT id
    INTO v_unit_id
    FROM public.cctv_repair_order_units
    WHERE order_id = v_order.id
      AND network_type = v_source.network_type
      AND unit_label = v_source.unit_label;

  END IF;

  UPDATE public.cctv_repair_orders SET updated_at=now() WHERE id=v_order.id;
  RETURN v_unit_id;

END;
$function$;

CREATE OR REPLACE FUNCTION public.cctv_repair_remove_unit(p_order_id bigint, p_unit_id bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_center_id bigint;
  v_order public.cctv_repair_orders%ROWTYPE;
  v_unit public.cctv_repair_order_units%ROWTYPE;
BEGIN

  -- 1. ต้องเข้าสู่ระบบ
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อน'
      USING ERRCODE = '42501';
  END IF;

  -- 2. ตรวจบัญชีและสิทธิ์
  SELECT
    lower(btrim(p.role)),
    p.center_id
  INTO
    v_role,
    v_center_id
  FROM public.profiles p
  WHERE p.id = v_user_id
    AND p.active IS TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่มีสิทธิ์ใช้งาน'
      USING ERRCODE = '42501';
  END IF;

  -- 3. ตรวจใบงาน และล็อกป้องกันการแก้พร้อมกัน
  SELECT *
  INTO v_order
  FROM public.cctv_repair_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบใบแจ้งซ่อม';
  END IF;

  -- 4. ตรวจสิทธิ์ศูนย์
  IF v_role IN ('admin', 'supervisor') THEN
    NULL;

  ELSIF v_role IN ('center', 'operator')
     AND v_center_id = v_order.center_id THEN
    NULL;

  ELSE
    RAISE EXCEPTION 'ไม่มีสิทธิ์แก้ไขใบงานนี้'
      USING ERRCODE = '42501';
  END IF;

  -- 5. ลบรายการได้เฉพาะฉบับร่าง
  IF v_order.status NOT IN ('draft','submitted','accepted','in_progress')
     OR v_order.center_id = 10
     OR (v_order.status <> 'draft' AND v_order.repair_result_saved_at IS NOT NULL) THEN
    RAISE EXCEPTION
      'ใบงานส่งแล้ว ไม่สามารถลบตู้หรือด่านได้';
  END IF;

  -- 6. ตรวจว่ารายการอยู่ในใบงานจริง
  SELECT *
  INTO v_unit
  FROM public.cctv_repair_order_units
  WHERE id = p_unit_id
    AND order_id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบตู้หรือด่านในใบงานนี้';
  END IF;

  -- Do not leave an already submitted work order empty. Add replacement first.
  IF v_order.status <> 'draft' AND NOT EXISTS (
    SELECT 1 FROM public.cctv_repair_order_units u
    WHERE u.order_id=v_order.id AND u.id<>v_unit.id
  ) THEN RAISE EXCEPTION 'Add a replacement unit first, or cancel the entire order'; END IF;
  -- 7. ลบรายการออกจากใบ Draft
  DELETE FROM public.cctv_repair_order_units
  WHERE id = v_unit.id
    AND order_id = v_order.id;

  -- 8. เก็บประวัติว่าใครลบอะไร
  INSERT INTO public.cctv_repair_history (
    order_id,
    action,
    previous_status,
    new_status,
    actor_id,
    action_detail
  )
  VALUES (
    v_order.id,
    'unit_removed',
    v_order.status,
    v_order.status,
    v_user_id,
    jsonb_build_object(
      'unit_id', v_unit.id,
      'network_type', v_unit.network_type,
      'unit_label', v_unit.unit_label,
      'total_camera_count', v_unit.total_camera_count,
      'down_camera_count', v_unit.down_camera_count,
      'source_report_date', v_unit.source_report_date,
      'removed_snapshot', to_jsonb(v_unit)
    )
  );

  -- 9. อัปเดตเวลาที่แก้ไขใบงาน
  UPDATE public.cctv_repair_orders
  SET updated_at = now()
  WHERE id = v_order.id;

  RETURN true;

END;
$function$;

CREATE OR REPLACE FUNCTION public.cctv_repair_update_draft_info(p_order_id bigint, p_reporter_member_id text, p_outage_date date, p_outage_time time without time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_center_id bigint;

  v_order public.cctv_repair_orders%ROWTYPE;

  v_member_id text;
  v_member_name text;
  v_member_rank text;
  v_member_phone text;
BEGIN

  -- 1. ตรวจผู้ใช้งาน
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อน'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    lower(btrim(p.role)),
    p.center_id
  INTO
    v_role,
    v_center_id
  FROM public.profiles p
  WHERE p.id = v_user_id
    AND p.active IS TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่มีสิทธิ์ใช้งาน'
      USING ERRCODE = '42501';
  END IF;

  -- 2. ตรวจข้อมูลที่ส่งมา
  IF p_order_id IS NULL
     OR NULLIF(btrim(p_reporter_member_id), '') IS NULL
     OR p_outage_date IS NULL
     OR p_outage_time IS NULL
  THEN
    RAISE EXCEPTION
      'กรุณาเลือกผู้แจ้งและระบุวันเวลาที่กล้องดับ';
  END IF;

  -- 3. ล็อกใบงานระหว่างบันทึก
  SELECT *
  INTO v_order
  FROM public.cctv_repair_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบใบแจ้งซ่อม';
  END IF;

  -- 4. ตรวจสิทธิ์ศูนย์
  IF v_role IN ('admin', 'supervisor') THEN
    NULL;

  ELSIF v_role IN ('center', 'operator')
     AND v_center_id = v_order.center_id THEN
    NULL;

  ELSE
    RAISE EXCEPTION 'ไม่มีสิทธิ์แก้ไขใบงานนี้'
      USING ERRCODE = '42501';
  END IF;

  -- 5. แก้ไขได้เฉพาะ Draft
  IF v_order.status NOT IN ('draft','submitted','accepted','in_progress')
     OR v_order.center_id = 10
     OR (v_order.status <> 'draft' AND v_order.repair_result_saved_at IS NOT NULL) THEN
    RAISE EXCEPTION
      'ใบงานนี้ส่งแล้ว ไม่สามารถแก้ไขข้อมูลผู้แจ้งได้';
  END IF;

  -- 6. วันที่กล้องดับต้องไม่เกินวันที่รายงาน
  IF p_outage_date > v_order.report_date THEN
    RAISE EXCEPTION
      'วันที่กล้องดับต้องไม่เกินวันที่รายงาน';
  END IF;

  -- 7. ดึงข้อมูลสมาชิกจากศูนย์ของใบงานจริง
  SELECT
    m.id::text,
    m.name,
    m.rank,
    m.phone
  INTO
    v_member_id,
    v_member_name,
    v_member_rank,
    v_member_phone
  FROM public.center_members m
  WHERE m.center_id = v_order.center_id
    AND m.id::text = btrim(p_reporter_member_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'ไม่พบผู้แจ้งในรายชื่อสมาชิกของศูนย์นี้';
  END IF;

  IF coalesce(btrim(v_member_name), '') = '' THEN
    RAISE EXCEPTION 'สมาชิกที่เลือกไม่มีชื่อผู้แจ้ง';
  END IF;

  IF v_order.status <> 'draft' AND (
    v_member_phone IS NULL OR regexp_replace(v_member_phone, '[ -]', '', 'g') !~ '^0[0-9]{8,9}$'
  ) THEN RAISE EXCEPTION 'Reporter phone is invalid'; END IF;
  -- 8. บันทึกสำเนาข้อมูลลงใบงาน
  UPDATE public.cctv_repair_orders
  SET
    reporter_member_id = v_member_id,
    reporter_name = btrim(v_member_name),
    reporter_rank = NULLIF(btrim(v_member_rank), ''),
    reporter_phone = NULLIF(btrim(v_member_phone), ''),
    outage_date = p_outage_date,
    outage_time = p_outage_time,
    updated_at = now()
  WHERE id = v_order.id;

  -- 9. บันทึกประวัติ
  INSERT INTO public.cctv_repair_history (
    order_id,
    action,
    previous_status,
    new_status,
    actor_id,
    action_detail
  )
  VALUES (
    v_order.id,
    'draft_info_updated',
    v_order.status,
    v_order.status,
    v_user_id,
    jsonb_build_object(
      'reporter_member_id', v_member_id,
      'outage_date', p_outage_date,
      'outage_time', p_outage_time
    )
  );

  RETURN true;

END;
$function$;

CREATE OR REPLACE FUNCTION public.cctv_repair_center_cancel_order(p_order_id bigint, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_center_id bigint;
  v_username text;

  v_order public.cctv_repair_orders%ROWTYPE;
  v_reason text := nullif(btrim(p_reason), '');
  v_released boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อน'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    lower(btrim(p.role)),
    p.center_id,
    lower(btrim(coalesce(to_jsonb(p)->>'username', '')))
  INTO v_role, v_center_id, v_username
  FROM public.profiles p
  WHERE p.id = v_user_id
    AND p.active IS TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่มีสิทธิ์ใช้งาน'
      USING ERRCODE = '42501';
  END IF;

  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    RAISE EXCEPTION
      'กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 5 ตัวอักษร';
  END IF;

  SELECT *
  INTO v_order
  FROM public.cctv_repair_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบใบแจ้งซ่อม';
  END IF;

  IF v_order.center_id=10 OR NOT (
    v_role IN ('admin','supervisor') OR
    (v_role IN ('center','operator') AND v_center_id=v_order.center_id)
  ) THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
  IF v_order.status NOT IN ('submitted','accepted','in_progress') OR v_order.repair_result_saved_at IS NOT NULL THEN
    RAISE EXCEPTION
      'ใบงานสถานะนี้ไม่สามารถยกเลิกได้';
  END IF;

  -- Submitted tickets are never released by this new center cancellation RPC.
  v_released := false;

  INSERT INTO public.cctv_repair_history (
    order_id,
    action,
    previous_status,
    new_status,
    actor_id,
    action_detail
  )
  VALUES (
    v_order.id,
    'order_cancelled',
    v_order.status,
    'cancelled',
    v_user_id,
    jsonb_build_object(
      'ticket_no', v_order.ticket_no,
      'center_id', v_order.center_id,
      'team_code', v_order.team_code,
      'reason', v_reason,
      'number_released', v_released,
      'cancelled_at', now()
    )
  );

  UPDATE public.cctv_repair_orders
  SET
    status = 'cancelled',
    updated_at = now()
  WHERE id = v_order.id;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.cctv_repair_available_units_for_order(bigint), public.cctv_repair_center_cancel_order(bigint,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cctv_repair_available_units_for_order(bigint), public.cctv_repair_center_cancel_order(bigint,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
