BEGIN;
-- VSS_USAGE_CENTER_V4_ALL_STATUS: new migration; do not rerun V3.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.centers WHERE id=10 AND code='CENTER') THEN
    RAISE EXCEPTION 'Center 10 / CENTER not found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usage_center_settings WHERE singleton AND cutover=DATE '2023-01-01') THEN
    RAISE EXCEPTION 'V3 settings missing or unexpected';
  END IF;
  IF to_regprocedure('public.vss_usage_month(bigint,date)') IS NULL THEN
    RAISE EXCEPTION 'V3 monthly RPC missing';
  END IF;
END $$;
-- ASCII-only transport: decode exact UTF-8 bytes on PostgreSQL.
UPDATE public.centers
SET name=convert_from(decode('e0b8a8e0b89be0b8812ee0b895e0b8a32ee0b8aae0b8992e','hex'),'UTF8')
WHERE id=10 AND code='CENTER';
-- Preserve counts and existing authorization. Only completion metadata is global.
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
 ), status_roster AS (
   SELECT DISTINCT d.usage_date,c.id AS center_id,c.name
   FROM days d JOIN public.usage_center_sources s ON d.usage_date>=s.valid_from AND (s.valid_until IS NULL OR d.usage_date<s.valid_until)
   JOIN public.centers c ON c.id=s.center_id WHERE s.center_id<>10
 ), statuses AS (
   SELECT r.usage_date,r.center_id,r.name,
      count(DISTINCT u.incident_type) FILTER(WHERE u.event_count IS NOT NULL)::int AS recorded,
      CASE WHEN aggregate_mode OR r.center_id=p_center THEN coalesce(jsonb_object_agg(u.incident_type::text,u.event_count) FILTER(WHERE u.incident_type IS NOT NULL),'{}'::jsonb) ELSE NULL::jsonb END AS values,
      (q.confirmed_at IS NOT NULL AND count(DISTINCT u.incident_type) FILTER(WHERE u.event_count IS NOT NULL)=4) AS confirmed,
      q.confirmed_at
   FROM status_roster r LEFT JOIN public.usage_daily_stats u ON u.center_id=r.center_id AND u.usage_date=r.usage_date AND u.incident_type::text IN ('unrest','accident','crime','lpr_ai')
   LEFT JOIN public.usage_daily_confirmations q ON q.center_id=r.center_id AND q.usage_date=r.usage_date
   GROUP BY r.usage_date,r.center_id,r.name,q.confirmed_at
 ) SELECT jsonb_build_object('cutover',cutoff,'aggregate',aggregate_mode,
   'rows',coalesce((SELECT jsonb_agg(to_jsonb(counts) ORDER BY usage_date,incident_type) FROM counts),'[]'::jsonb),
   'statuses',coalesce((SELECT jsonb_agg(to_jsonb(statuses) ORDER BY usage_date,name) FROM statuses),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.vss_usage_month(bigint,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.vss_usage_month(bigint,date) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
