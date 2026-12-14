-- CCTV LPR target fields V2. Update only validator, preserve existing rows and RLS.
BEGIN;
SET LOCAL lock_timeout='10s';
DO $guard$ BEGIN
 IF to_regprocedure('public.cr_validate_lpr_review(jsonb,text,text)') IS NULL OR
    to_regprocedure('public.cr_save_draft_with_lpr_review(jsonb,jsonb,jsonb,jsonb)') IS NULL OR
    to_regprocedure('public.cr_save_revision_with_lpr_review(uuid,bigint,jsonb,jsonb,jsonb,jsonb,uuid[],jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Install CCTV LPR landscape review migration first';
 END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.cr_validate_lpr_review(p_review jsonb,p_subtype text,p_event_type text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $fn$
DECLARE result jsonb:='{}'::jsonb; k text; v jsonb; g text; statuses jsonb; item text;
BEGIN
 IF p_subtype IS DISTINCT FROM 'LPR' OR p_event_type IS DISTINCT FROM '4' THEN RETURN '{}'::jsonb; END IF;
 IF jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR octet_length(p_review::text)>80000 THEN
  RAISE EXCEPTION 'Invalid LPR review payload';
 END IF;
 FOREACH k IN ARRAY ARRAY['vehicle_type','warrant_category','tracking_code','brand','model','color','vehicle_description','target_name','watch_level','response_plan','blacklist_status','legacy_warrant_category','legacy_tracking_code','source_id','note'] LOOP
  v:=p_review->k;
  IF v IS NOT NULL AND jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid review field: %',k; END IF;
  item:=COALESCE(p_review->>k,'');
  IF length(item)>(CASE WHEN k='source_id' THEN 100 ELSE 2000 END) THEN RAISE EXCEPTION 'Review field too long: %',k; END IF;
  result:=result||jsonb_build_object(k,item);
 END LOOP;
 IF result->>'warrant_category' NOT IN ('','A','B') THEN RAISE EXCEPTION 'Invalid warrant category'; END IF;
 IF result->>'tracking_code' <> '' AND (result->>'warrant_category'='' OR
    result->>'tracking_code' !~ '^[AB](0[1-9]|[1-9][0-9])$' OR
    left(result->>'tracking_code',1) IS DISTINCT FROM result->>'warrant_category') THEN
   RAISE EXCEPTION 'Tracking code does not match warrant category';
 END IF;
 FOREACH g IN ARRAY ARRAY['checks','actions'] LOOP
  IF p_review ? g AND jsonb_typeof(p_review->g) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid review status group'; END IF;
  statuses:='{}'::jsonb;
  FOREACH k IN ARRAY (CASE WHEN g='checks' THEN ARRAY['plate','type','warrant','tracking','vehicle','target'] ELSE ARRAY['report','send','arrange'] END) LOOP
   item:=COALESCE(p_review->g->>k,'pending');
   IF (g='checks' AND item NOT IN ('pending','confirmed','mismatch','na')) OR
      (g='actions' AND item NOT IN ('pending','done','na')) THEN RAISE EXCEPTION 'Invalid review status: %',k; END IF;
   statuses:=statuses||jsonb_build_object(k,item);
  END LOOP;
  result:=result||jsonb_build_object(g,statuses);
 END LOOP;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.cr_validate_lpr_review(jsonb,text,text) FROM PUBLIC,anon,authenticated;

DO $test$
DECLARE v jsonb; sample jsonb;
BEGIN
 v:=public.cr_validate_lpr_review('{"vehicle_type":"รถจักรยานยนต์","warrant_category":"A","tracking_code":"A01","brand":"Honda","model":"Wave","color":"แดง","vehicle_description":"old","checks":{"target":"confirmed"}}'::jsonb,'LPR','4');
 IF v->>'brand' IS DISTINCT FROM 'Honda' OR v->>'model' IS DISTINCT FROM 'Wave' OR v->>'color' IS DISTINCT FROM 'แดง' OR v->>'vehicle_type' IS DISTINCT FROM 'รถจักรยานยนต์' OR v->>'tracking_code' IS DISTINCT FROM 'A01' OR v->>'vehicle_description' IS DISTINCT FROM 'old' OR v->'checks'->>'target' IS DISTINCT FROM 'confirmed' THEN RAISE EXCEPTION 'LPR round-trip test failed'; END IF;
 v:=public.cr_validate_lpr_review('{"warrant_category":"B","tracking_code":"B99"}'::jsonb,'LPR','4');
 IF v->>'tracking_code' IS DISTINCT FROM 'B99' THEN RAISE EXCEPTION 'B99 test failed'; END IF;
 FOREACH sample IN ARRAY ARRAY['{"warrant_category":"A","tracking_code":"B01"}'::jsonb,'{"warrant_category":"C"}'::jsonb,'{"tracking_code":"A01"}'::jsonb,'{"warrant_category":"A","tracking_code":"A00"}'::jsonb] LOOP
  BEGIN
   PERFORM public.cr_validate_lpr_review(sample,'LPR','4');
   RAISE EXCEPTION 'Invalid category/code was accepted' USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
  END;
 END LOOP;
 IF public.cr_validate_lpr_review('{}'::jsonb,'FACE ID','4')<>'{}'::jsonb THEN RAISE EXCEPTION 'Non-LPR guard failed'; END IF;
END $test$;
NOTIFY pgrst,'reload schema';
COMMIT;
