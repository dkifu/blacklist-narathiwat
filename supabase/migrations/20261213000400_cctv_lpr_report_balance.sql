-- CCTV LPR report balance V1
-- จำกัดรหัสติดตามเหลือ A01-A03 / B01-B03 และลดหัวข้อตรวจสอบเหลือ 3 รายการ
BEGIN;
SET LOCAL lock_timeout='10s';

DO $guard$
BEGIN
  IF to_regprocedure('public.cr_validate_lpr_review(jsonb,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing public.cr_validate_lpr_review(jsonb,text,text)';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.cr_validate_lpr_review(p_review jsonb,p_subtype text,p_event_type text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path=''
AS $fn$
DECLARE
  out_review jsonb := '{}'::jsonb;
  field_key text;
  field_value jsonb;
  group_key text;
  status_object jsonb;
  field_text text;
  category text;
  tracking text;
BEGIN
  IF p_subtype IS DISTINCT FROM 'LPR' OR p_event_type IS DISTINCT FROM '4' THEN
    RETURN '{}'::jsonb;
  END IF;

  IF jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR octet_length(p_review::text) > 80000 THEN
    RAISE EXCEPTION 'Invalid LPR review payload';
  END IF;

  FOREACH field_key IN ARRAY ARRAY[
    'vehicle_type','warrant_category','tracking_code','brand','model','color',
    'vehicle_description','target_name','watch_level','response_plan','blacklist_status',
    'legacy_warrant_category','legacy_tracking_code','source_id','note'
  ] LOOP
    field_value := p_review -> field_key;
    IF field_value IS NOT NULL AND jsonb_typeof(field_value) IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Invalid review field: %', field_key;
    END IF;
    field_text := COALESCE(p_review ->> field_key, '');
    IF length(field_text) > (CASE WHEN field_key='source_id' THEN 100 ELSE 2000 END) THEN
      RAISE EXCEPTION 'Review field too long: %', field_key;
    END IF;
    out_review := jsonb_set(out_review, ARRAY[field_key], to_jsonb(field_text), true);
  END LOOP;

  category := out_review ->> 'warrant_category';
  tracking := out_review ->> 'tracking_code';

  IF category NOT IN ('','A','B') THEN
    RAISE EXCEPTION 'Invalid warrant category';
  END IF;

  IF tracking <> '' AND (
      category = '' OR
      tracking !~ '^[AB]0[1-3]$' OR
      left(tracking,1) IS DISTINCT FROM category
  ) THEN
    RAISE EXCEPTION 'Tracking code does not match warrant category';
  END IF;

  FOREACH group_key IN ARRAY ARRAY['checks','actions'] LOOP
    IF p_review ? group_key AND jsonb_typeof(p_review -> group_key) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid review status group';
    END IF;

    status_object := '{}'::jsonb;
    FOREACH field_key IN ARRAY (
      CASE WHEN group_key='checks'
        THEN ARRAY['plate','type','vehicle','warrant','tracking','target']
        ELSE ARRAY['report','send','arrange','a_contact','a_report','a_send','a_arrange','a_follow','b_report','b_send','b_arrange']
      END
    ) LOOP
      field_text := COALESCE(p_review #>> ARRAY[group_key,field_key], 'pending');
      IF (group_key='checks' AND field_text NOT IN ('pending','confirmed','mismatch','na')) OR
         (group_key='actions' AND field_text NOT IN ('pending','done','na')) THEN
        RAISE EXCEPTION 'Invalid review status: %', field_key;
      END IF;

      IF group_key='actions' AND (
        (left(field_key,2)='a_' AND category<>'A') OR
        (left(field_key,2)='b_' AND category<>'B')
      ) THEN
        field_text := 'pending';
      END IF;

      status_object := jsonb_set(status_object, ARRAY[field_key], to_jsonb(field_text), true);
    END LOOP;

    out_review := jsonb_set(out_review, ARRAY[group_key], status_object, true);
  END LOOP;

  RETURN out_review;
END
$fn$;

REVOKE ALL ON FUNCTION public.cr_validate_lpr_review(jsonb,text,text) FROM PUBLIC, anon, authenticated;

DO $test$
DECLARE
  actual jsonb;
  sample jsonb;
BEGIN
  sample := jsonb_build_object(
    'vehicle_type','รถจักรยานยนต์',
    'warrant_category','A',
    'tracking_code','A01',
    'brand','Honda',
    'model','Wave',
    'color','แดง',
    'vehicle_description','Honda Wave สีแดง',
    'checks',jsonb_build_object('plate','confirmed','type','confirmed','vehicle','mismatch'),
    'actions',jsonb_build_object('a_contact','done','report','done')
  );
  actual := public.cr_validate_lpr_review(sample,'LPR','4');
  IF (actual ->> 'tracking_code') IS DISTINCT FROM 'A01'
     OR (actual -> 'checks' ->> 'plate') IS DISTINCT FROM 'confirmed'
     OR (actual -> 'checks' ->> 'type') IS DISTINCT FROM 'confirmed'
     OR (actual -> 'checks' ->> 'vehicle') IS DISTINCT FROM 'mismatch' THEN
    RAISE EXCEPTION 'LPR round-trip and default statuses failed: %', actual;
  END IF;
  RAISE NOTICE 'LPR round-trip and default statuses passed';

  actual := public.cr_validate_lpr_review('{"warrant_category":"B","tracking_code":"B03"}'::jsonb,'LPR','4');
  IF (actual ->> 'tracking_code') IS DISTINCT FROM 'B03' THEN
    RAISE EXCEPTION 'B03 test failed';
  END IF;

  FOREACH sample IN ARRAY ARRAY[
    '{"warrant_category":"A","tracking_code":"A04"}'::jsonb,
    '{"warrant_category":"B","tracking_code":"B04"}'::jsonb,
    '{"warrant_category":"A","tracking_code":"B01"}'::jsonb,
    '{"warrant_category":"C"}'::jsonb,
    '{"tracking_code":"A01"}'::jsonb,
    '{"warrant_category":"A","tracking_code":"A00"}'::jsonb,
    '{"checks":{"plate":"invalid"}}'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.cr_validate_lpr_review(sample,'LPR','4');
      RAISE EXCEPTION 'Invalid payload was accepted: %', sample USING ERRCODE='XX000';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      NULL;
    END;
  END LOOP;
  RAISE NOTICE 'LPR category, tracking code and check validation passed';

  actual := public.cr_validate_lpr_review('{"warrant_category":"A","tracking_code":"A02","actions":{"a_contact":"done","a_follow":"done","b_report":"done"}}'::jsonb,'LPR','4');
  IF NOT (actual @> '{"actions":{"a_contact":"done","a_follow":"done","b_report":"pending"}}'::jsonb) THEN
    RAISE EXCEPTION 'Action Plan A test failed: %', actual;
  END IF;
  actual := public.cr_validate_lpr_review('{"warrant_category":"B","tracking_code":"B01","actions":{"b_report":"done","b_send":"na","a_follow":"done"}}'::jsonb,'LPR','4');
  IF NOT (actual @> '{"actions":{"b_report":"done","b_send":"na","b_arrange":"pending","a_follow":"pending"}}'::jsonb) THEN
    RAISE EXCEPTION 'Action Plan B test failed: %', actual;
  END IF;
  RAISE NOTICE 'Action Plan A/B and status isolation passed';

  IF public.cr_validate_lpr_review('{}'::jsonb,'FACE ID','4') IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'Non-LPR guard failed';
  END IF;
  RAISE NOTICE 'Non-LPR guard passed';
END
$test$;

NOTIFY pgrst, 'reload schema';
COMMIT;
