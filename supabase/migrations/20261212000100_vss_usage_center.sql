BEGIN;
-- VSS_USAGE_CENTER_V2_ALL_HISTORY: no deletes or backfills of existing usage counts.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.centers WHERE id = 10 AND code = 'CENTER') THEN
    RAISE EXCEPTION 'Check center ID 10 / CENTER before applying';
  END IF;
  IF (SELECT array_agg(id::bigint ORDER BY id) FROM public.centers WHERE active AND id<>10)
     IS DISTINCT FROM ARRAY[1,2,4,7,8,9]::bigint[] THEN
    RAISE EXCEPTION 'Active source roster differs from the six verified centers; review before applying';
  END IF;
  IF to_regclass('public.usage_center_settings') IS NOT NULL OR
     to_regclass('public.usage_center_sources') IS NOT NULL OR
     to_regclass('public.usage_daily_confirmations') IS NOT NULL THEN
    RAISE EXCEPTION 'V1 or another usage migration may already have run; stop and review';
  END IF;
  IF EXISTS (SELECT 1 FROM public.usage_daily_stats GROUP BY center_id,usage_date,incident_type HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate daily records: resolve before migration';
  END IF;
  IF EXISTS (SELECT 1 FROM public.usage_monthly_stats GROUP BY center_id,month_start,incident_type HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate monthly records: resolve before migration';
  END IF;
END $$;
UPDATE public.centers SET name = 'ศปก.ตร.สน.' WHERE id = 10;
CREATE TABLE IF NOT EXISTS public.usage_center_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  cutover date NOT NULL CHECK (extract(day FROM cutover) = 1)
);
INSERT INTO public.usage_center_settings(singleton,cutover) VALUES(true,DATE '2023-01-01') ON CONFLICT DO NOTHING;
DO $$ BEGIN
 IF (SELECT cutover FROM public.usage_center_settings WHERE singleton) <> DATE '2023-01-01' THEN
   RAISE EXCEPTION 'Existing cutover differs; do not change historical reporting silently';
 END IF;
END $$;
-- Date-effective roster. Seed current active centers only on initial migration.
CREATE TABLE IF NOT EXISTS public.usage_center_sources (
  center_id bigint NOT NULL REFERENCES public.centers(id),
  valid_from date NOT NULL,
  valid_until date,
  PRIMARY KEY(center_id,valid_from),
  CHECK(center_id <> 10), CHECK(valid_until IS NULL OR valid_until > valid_from)
);
INSERT INTO public.usage_center_sources(center_id,valid_from)
SELECT id,DATE '2023-01-01' FROM public.centers WHERE active AND id <> 10
AND NOT EXISTS (SELECT 1 FROM public.usage_center_sources)
ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.usage_daily_confirmations (
  center_id bigint NOT NULL REFERENCES public.centers(id),
  usage_date date NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by uuid NOT NULL,
  PRIMARY KEY(center_id,usage_date), CHECK(center_id <> 10)
);
ALTER TABLE public.usage_center_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_center_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_daily_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usage_center_settings,public.usage_center_sources,public.usage_daily_confirmations FROM PUBLIC,anon,authenticated;

-- VSS_USAGE_CENTER_V3_PERMISSIONS: enforce active profile and recognized roles.
-- Reuse existing access helpers. Center/oper assigned to 10 may read its
-- aggregate and its source centers; they cannot write another center.
CREATE OR REPLACE FUNCTION public.vss_usage_check(p_center bigint,p_write boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE app_role text := public.current_app_role();
        app_center bigint := public.current_app_center_id();
BEGIN
 IF auth.uid() IS NULL OR p_center IS NULL OR p_write IS NULL
    OR app_role IS NULL OR app_role NOT IN ('admin','supervisor','center','oper')
    OR NOT EXISTS (SELECT 1 FROM public.centers c WHERE c.id=p_center)
 THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 IF p_write AND p_center=10 THEN
   RAISE EXCEPTION 'Center 10 is read-only' USING ERRCODE='42501';
 END IF;
 IF public.can_access_usage_center(p_center) IS TRUE THEN RETURN; END IF;
 IF NOT p_write AND app_role IN ('center','oper') AND app_center=10
    AND EXISTS (SELECT 1 FROM public.usage_center_sources s WHERE s.center_id=p_center)
 THEN RETURN; END IF;
 RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.vss_usage_check(bigint,boolean) FROM PUBLIC,anon,authenticated;

-- Protect direct old-client writes and invalidate confirmations if values change elsewhere.
CREATE OR REPLACE FUNCTION public.vss_usage_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 -- Protect old clients, admin and service-role writes as well as RPC writes.
 -- Explicit branches avoid referencing an absent OLD or NEW record.
 IF TG_OP <> 'INSERT' THEN
   IF OLD.center_id=10 THEN RAISE EXCEPTION 'Center 10 is read-only' USING ERRCODE='42501'; END IF;
   IF auth.uid() IS NOT NULL THEN PERFORM public.vss_usage_check(OLD.center_id,true); END IF;
 END IF;
 IF TG_OP <> 'DELETE' THEN
   IF NEW.center_id=10 THEN RAISE EXCEPTION 'Center 10 is read-only' USING ERRCODE='42501'; END IF;
   IF auth.uid() IS NOT NULL THEN PERFORM public.vss_usage_check(NEW.center_id,true); END IF;
 END IF;
 IF TG_TABLE_NAME='usage_daily_stats' THEN
   IF TG_OP='UPDATE' THEN
     IF OLD.center_id=NEW.center_id AND OLD.usage_date=NEW.usage_date AND OLD.incident_type=NEW.incident_type
       AND OLD.event_count IS NOT DISTINCT FROM NEW.event_count THEN RETURN NEW; END IF;
   END IF;
   IF TG_OP <> 'INSERT' THEN DELETE FROM public.usage_daily_confirmations WHERE center_id=OLD.center_id AND usage_date=OLD.usage_date; END IF;
   IF TG_OP <> 'DELETE' THEN DELETE FROM public.usage_daily_confirmations WHERE center_id=NEW.center_id AND usage_date=NEW.usage_date; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.vss_usage_guard() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS vss_usage_guard ON public.usage_daily_stats;
CREATE TRIGGER vss_usage_guard BEFORE INSERT OR UPDATE OR DELETE ON public.usage_daily_stats FOR EACH ROW EXECUTE FUNCTION public.vss_usage_guard();
DROP TRIGGER IF EXISTS vss_usage_guard ON public.usage_monthly_stats;
CREATE TRIGGER vss_usage_guard BEFORE INSERT OR UPDATE OR DELETE ON public.usage_monthly_stats FOR EACH ROW EXECUTE FUNCTION public.vss_usage_guard();

-- All 4 counts and confirmation in one transaction. Missing (null) != 0.
CREATE OR REPLACE FUNCTION public.vss_usage_save(p_center bigint,p_date date,p_values jsonb,p_expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k text; old_count bigint; new_count bigint; expected bigint; row_exists boolean;
BEGIN
 PERFORM public.vss_usage_check(p_center,true);
 IF p_date IS NULL OR p_date<DATE '2023-01-01' OR p_date>(now() AT TIME ZONE 'Asia/Bangkok')::date THEN RAISE EXCEPTION 'Invalid date'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.centers WHERE id=p_center AND active) THEN RAISE EXCEPTION 'Inactive center'; END IF;
 IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid payload'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('vss_usage:'||p_center||':'||p_date,0));
 -- Locks all existing rows in a consistent order. A unique index protects absent rows.
 FOREACH k IN ARRAY ARRAY['unrest','accident','crime','lpr_ai'] LOOP
   IF NOT (p_values ? k) OR NOT (p_expected ? k) OR coalesce(p_values->>k,'') !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Invalid count: %',k; END IF;
   new_count := (p_values->>k)::bigint;
   IF new_count>2147483647 THEN RAISE EXCEPTION 'Count exceeds integer limit'; END IF;
   expected := (p_expected->>k)::bigint;
   SELECT event_count INTO old_count FROM public.usage_daily_stats WHERE center_id=p_center AND usage_date=p_date AND incident_type::text=k FOR UPDATE;
   row_exists := FOUND;
   IF old_count IS DISTINCT FROM expected OR (row_exists AND expected IS NULL) THEN RAISE EXCEPTION 'ข้อมูลถูกแก้ไขจากเครื่องอื่น กรุณาโหลดใหม่'; END IF;
   IF row_exists THEN
     UPDATE public.usage_daily_stats SET event_count=new_count WHERE center_id=p_center AND usage_date=p_date AND incident_type::text=k;
   ELSE
     -- Use the actual incident_type column type (text or enum).
     INSERT INTO public.usage_daily_stats(center_id,usage_date,incident_type,event_count)
     SELECT r.center_id,r.usage_date,r.incident_type,r.event_count
     FROM jsonb_populate_record(NULL::public.usage_daily_stats,jsonb_build_object('center_id',p_center,'usage_date',p_date,'incident_type',k,'event_count',new_count)) r;
   END IF;
 END LOOP;
 INSERT INTO public.usage_daily_confirmations(center_id,usage_date,confirmed_at,confirmed_by)
 VALUES(p_center,p_date,clock_timestamp(),auth.uid()) ON CONFLICT(center_id,usage_date)
 DO UPDATE SET confirmed_at=excluded.confirmed_at,confirmed_by=excluded.confirmed_by;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS vss_usage_daily_unique ON public.usage_daily_stats(center_id,usage_date,incident_type);
REVOKE ALL ON FUNCTION public.vss_usage_save(bigint,date,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vss_usage_save(bigint,date,jsonb,jsonb) TO authenticated;

-- A single snapshot for totals + completeness, no PostgREST row-limit truncation.
CREATE OR REPLACE FUNCTION public.vss_usage_month(p_center bigint,p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cutoff date; end_date date; aggregate_mode boolean; result jsonb;
BEGIN
 PERFORM public.vss_usage_check(p_center,false);
 IF p_month IS NULL OR extract(day FROM p_month)<>1 OR p_month<DATE '2023-01-01' THEN RAISE EXCEPTION 'Invalid month'; END IF;
 SELECT cutover INTO STRICT cutoff FROM public.usage_center_settings WHERE singleton;
 end_date := (p_month+interval '1 month')::date;
 aggregate_mode := p_center=10;
 WITH days AS (SELECT d::date AS usage_date FROM generate_series(p_month::timestamp,(end_date-1)::timestamp,interval '1 day') d),
 roster AS (
   SELECT DISTINCT d.usage_date,c.id AS center_id,c.name
   FROM days d JOIN public.usage_center_sources s ON d.usage_date>=s.valid_from AND (s.valid_until IS NULL OR d.usage_date<s.valid_until)
   JOIN public.centers c ON c.id=s.center_id WHERE aggregate_mode AND s.center_id<>10
   UNION ALL SELECT d.usage_date,c.id,c.name FROM days d JOIN public.centers c ON c.id=p_center WHERE NOT aggregate_mode
 ), counts AS (
   SELECT u.usage_date,u.incident_type::text AS incident_type,sum(u.event_count) AS event_count
   FROM public.usage_daily_stats u JOIN roster r ON r.center_id=u.center_id AND r.usage_date=u.usage_date
   WHERE u.incident_type::text IN ('unrest','accident','crime','lpr_ai') GROUP BY 1,2
 ), statuses AS (
   SELECT r.usage_date,r.center_id,r.name,
      count(DISTINCT u.incident_type) FILTER(WHERE u.event_count IS NOT NULL)::int AS recorded,
      coalesce(jsonb_object_agg(u.incident_type::text,u.event_count) FILTER(WHERE u.incident_type IS NOT NULL),'{}'::jsonb) AS values,
      (q.confirmed_at IS NOT NULL AND count(DISTINCT u.incident_type) FILTER(WHERE u.event_count IS NOT NULL)=4) AS confirmed,
      q.confirmed_at
   FROM roster r LEFT JOIN public.usage_daily_stats u ON u.center_id=r.center_id AND u.usage_date=r.usage_date AND u.incident_type::text IN ('unrest','accident','crime','lpr_ai')
   LEFT JOIN public.usage_daily_confirmations q ON q.center_id=r.center_id AND q.usage_date=r.usage_date
   GROUP BY r.usage_date,r.center_id,r.name,q.confirmed_at
 ) SELECT jsonb_build_object('cutover',cutoff,'aggregate',aggregate_mode,
   'rows',coalesce((SELECT jsonb_agg(to_jsonb(counts) ORDER BY usage_date,incident_type) FROM counts),'[]'::jsonb),
   'statuses',coalesce((SELECT jsonb_agg(to_jsonb(statuses) ORDER BY usage_date,name) FROM statuses),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.vss_usage_month(bigint,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vss_usage_month(bigint,date) TO authenticated;

-- Resolve monthly overrides PER SOURCE, then sum. Center 10 is never a source.
-- A manual override belongs to an entire month; do not use it for a partially eligible source month.
CREATE OR REPLACE FUNCTION public.vss_usage_yearly_center(p_center bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cutoff date; today date := (now() AT TIME ZONE 'Asia/Bangkok')::date; result jsonb;
BEGIN
 PERFORM public.vss_usage_check(p_center,false);
 SELECT cutover INTO STRICT cutoff FROM public.usage_center_settings WHERE singleton;
 WITH daily AS (
  SELECT u.center_id,date_trunc('month',u.usage_date)::date AS month_start,
         u.incident_type::text AS incident_type,sum(u.event_count) AS event_count
  FROM public.usage_daily_stats u
  WHERE u.usage_date>=DATE '2023-01-01' AND u.usage_date<=today
    AND u.incident_type::text IN ('unrest','accident','crime','lpr_ai')
    AND ((p_center<>10 AND u.center_id=p_center) OR
         (p_center=10 AND u.center_id<>10 AND EXISTS (
           SELECT 1 FROM public.usage_center_sources s WHERE s.center_id=u.center_id
           AND u.usage_date>=s.valid_from AND (s.valid_until IS NULL OR u.usage_date<s.valid_until))))
  GROUP BY 1,2,3
 ), manual AS (
  SELECT m.center_id,m.month_start,m.incident_type::text AS incident_type,m.event_count
  FROM public.usage_monthly_stats m
  WHERE m.month_start>=DATE '2023-01-01' AND m.month_start<=today
    AND m.event_count IS NOT NULL AND m.incident_type::text IN ('unrest','accident','crime','lpr_ai')
    AND ((p_center<>10 AND m.center_id=p_center) OR
         (p_center=10 AND m.center_id<>10 AND EXISTS (
           SELECT 1 FROM public.usage_center_sources s WHERE s.center_id=m.center_id
           AND m.month_start>=s.valid_from
           AND (s.valid_until IS NULL OR s.valid_until>=LEAST((m.month_start+interval '1 month')::date,today+1)))))
 ), per_center AS (
  SELECT coalesce(m.month_start,d.month_start) AS month_start,
         coalesce(m.incident_type,d.incident_type) AS incident_type,
         coalesce(m.event_count,d.event_count) AS event_count
  FROM daily d FULL JOIN manual m USING(center_id,month_start,incident_type)
 ), resolved AS (
  SELECT month_start,incident_type,sum(event_count) AS event_count
  FROM per_center GROUP BY month_start,incident_type
 ) SELECT jsonb_build_object('cutover',cutoff,'rows',coalesce(jsonb_agg(to_jsonb(resolved) ORDER BY month_start,incident_type),'[]'::jsonb)) INTO result FROM resolved;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.vss_usage_yearly_center(bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vss_usage_yearly_center(bigint) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
