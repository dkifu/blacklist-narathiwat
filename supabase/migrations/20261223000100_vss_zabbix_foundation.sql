-- Phase 1: isolated data and visibility, no collector or changes to legacy data.
BEGIN;
CREATE TABLE public.vss_camera_monitor_modes (
 center_id bigint PRIMARY KEY REFERENCES public.centers(id),
 show_ping boolean NOT NULL DEFAULT true,
 show_zabbix boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.vss_camera_monitor_modes(center_id)
 SELECT id FROM public.centers WHERE id IN (1,2,4,7,8,9,10);
CREATE FUNCTION public.vss_zabbix_is_admin() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
 AS $$ SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE AND lower(p.role::text)='admin') $$;
CREATE FUNCTION public.vss_zabbix_can_access(p_center bigint) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
 AS $$ SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE AND (
 lower(p.role::text) IN ('admin','supervisor')
 OR (lower(p.role::text) IN ('center','operator') AND (p.center_id=p_center OR (p.center_id=10 AND public.camera_can_view_all_centers())))
 )) $$;
CREATE FUNCTION public.vss_zabbix_can_read(p_center bigint) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
 AS $$ SELECT public.vss_zabbix_can_access(p_center) AND (public.vss_zabbix_is_admin() OR EXISTS(SELECT 1 FROM public.vss_camera_monitor_modes m WHERE m.center_id=p_center AND m.show_zabbix)) $$;
REVOKE ALL ON FUNCTION public.vss_zabbix_is_admin(), public.vss_zabbix_can_access(bigint), public.vss_zabbix_can_read(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vss_zabbix_is_admin(), public.vss_zabbix_can_access(bigint), public.vss_zabbix_can_read(bigint) TO authenticated,service_role;

ALTER TABLE public.vss_camera_monitor_modes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vss_camera_monitor_modes FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vss_camera_monitor_modes TO authenticated;
GRANT UPDATE(show_ping,show_zabbix) ON public.vss_camera_monitor_modes TO authenticated;
GRANT ALL ON public.vss_camera_monitor_modes TO service_role;
CREATE POLICY vss_modes_read ON public.vss_camera_monitor_modes FOR SELECT TO authenticated USING(public.vss_zabbix_can_access(center_id));
CREATE POLICY vss_modes_admin_update ON public.vss_camera_monitor_modes FOR UPDATE TO authenticated USING(public.vss_zabbix_is_admin()) WITH CHECK(public.vss_zabbix_is_admin());
CREATE FUNCTION public.vss_zabbix_mode_touch() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.vss_zabbix_mode_touch() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER vss_modes_touch BEFORE UPDATE ON public.vss_camera_monitor_modes FOR EACH ROW EXECUTE FUNCTION public.vss_zabbix_mode_touch();

CREATE TABLE public.vss_zabbix_latest (
 center_id bigint NOT NULL REFERENCES public.centers(id),
 ip inet NOT NULL,
 method text NOT NULL CHECK(method IN ('icmp','snmp','tcp')),
 metric_key text NOT NULL CHECK(metric_key ~ '^[a-z][a-z0-9_]{0,63}$'),
 value_number double precision,
 value_text text,
 observed_at timestamptz,
 fetched_at timestamptz NOT NULL DEFAULT now(),
 error text,
 PRIMARY KEY(center_id,ip,method,metric_key),
 CHECK(masklen(ip)=CASE family(ip) WHEN 4 THEN 32 ELSE 128 END),
 CHECK(value_number IS NULL OR (value_number > '-Infinity'::float8 AND value_number < 'Infinity'::float8))
);
ALTER TABLE public.vss_zabbix_latest ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vss_zabbix_latest FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vss_zabbix_latest TO authenticated;
GRANT ALL ON public.vss_zabbix_latest TO service_role;
CREATE POLICY vss_zabbix_latest_read ON public.vss_zabbix_latest FOR SELECT TO authenticated USING(public.vss_zabbix_can_read(center_id));
-- History and private mapping reserved for collector phase; no browser write permissions.
CREATE TABLE public.vss_zabbix_history (LIKE public.vss_zabbix_latest INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
ALTER TABLE public.vss_zabbix_history ADD PRIMARY KEY(center_id,ip,method,metric_key,fetched_at);
ALTER TABLE public.vss_zabbix_history ADD FOREIGN KEY(center_id) REFERENCES public.centers(id);
ALTER TABLE public.vss_zabbix_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vss_zabbix_history FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vss_zabbix_history TO authenticated;
GRANT ALL ON public.vss_zabbix_history TO service_role;
CREATE POLICY vss_zabbix_history_read ON public.vss_zabbix_history FOR SELECT TO authenticated USING(public.vss_zabbix_can_read(center_id));
CREATE TABLE public.vss_zabbix_host_mapping (
 center_id bigint NOT NULL REFERENCES public.centers(id), ip inet NOT NULL,
 zabbix_hostid text NOT NULL, item_map jsonb NOT NULL DEFAULT '{}'::jsonb,
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(center_id,ip)
);
CREATE TABLE public.vss_zabbix_sync_logs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, center_id bigint NOT NULL REFERENCES public.centers(id),
 started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 status text NOT NULL CHECK(status IN ('running','success','partial','error')),
 matched_count integer, error_count integer, detail text
);
ALTER TABLE public.vss_zabbix_host_mapping ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vss_zabbix_sync_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vss_zabbix_host_mapping,public.vss_zabbix_sync_logs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.vss_zabbix_host_mapping,public.vss_zabbix_sync_logs TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.vss_zabbix_sync_logs_id_seq TO service_role;
COMMIT;
